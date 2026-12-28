import { open, unlink } from 'node:fs/promises'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'
import type { RollbackPreview, RollbackResult, RollbackTarget, Snapshot } from '../shared/types'
import { runCommand, runPowerShell } from './exec'
import { pathExists, readTextFile, writeTextFile } from './fsutil'
import { isProbablyElevatedPath } from './paths'
import { SnapshotService } from './snapshot'
import { SnapshotStore } from './store'
import { unifiedDiff } from './unifiedDiff'

export class RollbackService {
  constructor(
    private readonly store: SnapshotStore,
    private readonly snapshots: SnapshotService
  ) {}

  async preview(target: RollbackTarget): Promise<RollbackPreview> {
    const snapshot = await this.store.get(target.snapshotId)
    if (target.type === 'config') return previewConfig(snapshot, target)
    if (target.type === 'env') return previewEnv(snapshot, target)
    if (target.type === 'path-user') return previewUserPath(snapshot, target)
    return previewStartup(snapshot, target)
  }

  async execute(target: RollbackTarget): Promise<RollbackResult> {
    const preview = await this.preview(target)
    if (!preview.reversible) {
      return {
        ok: false,
        preview,
        error: preview.warning || 'This change is not reversible from DriftWatch.',
        requiresElevation: preview.requiresElevation,
        elevationGuidance: preview.elevationGuidance
      }
    }

    const safety = await this.snapshots.takeSnapshot({
      trigger: 'pre-rollback',
      label: 'Pre-rollback safety snapshot',
      notes: `Automatic backup before restoring ${preview.title}`
    })

    try {
      if (preview.requiresElevation && !(await canWriteTarget(target, preview))) {
        return {
          ok: false,
          preview,
          safetySnapshotId: safety.id,
          requiresElevation: true,
          elevationGuidance: preview.elevationGuidance,
          error: 'Administrator or root privileges are required to restore this item.'
        }
      }

      if (target.type === 'config') await restoreConfig(await this.store.get(target.snapshotId), target.key)
      else if (target.type === 'env') await restoreEnv(await this.store.get(target.snapshotId), target.key)
      else if (target.type === 'path-user') await restoreUserPath(await this.store.get(target.snapshotId))
      else await restoreStartup(await this.store.get(target.snapshotId), target.key)

      return { ok: true, preview, safetySnapshotId: safety.id }
    } catch (error) {
      const err = error as NodeJS.ErrnoException
      const elevation = err.code === 'EACCES' || err.code === 'EPERM'
      return {
        ok: false,
        preview,
        safetySnapshotId: safety.id,
        error: err.message,
        requiresElevation: elevation || preview.requiresElevation,
        elevationGuidance: elevation
          ? preview.elevationGuidance || elevationGuidanceFor(target)
          : preview.elevationGuidance
      }
    }
  }
}

async function previewConfig(snapshot: Snapshot, target: RollbackTarget): Promise<RollbackPreview> {
  const file = snapshot.categories.configs.files.find((entry) => entry.path === target.key)
  const hosts = snapshot.categories.devices.hosts
  const isHosts = target.key === hosts.path
  const restoreTo = isHosts ? hosts.contents : file?.contents
  const existsInSnapshot = isHosts ? hosts.readable : Boolean(file?.exists)
  const current = (await pathExists(target.key)) ? await safeRead(target.key) : '(file does not exist)'
  const requiresElevation = isProbablyElevatedPath(target.key)
  const reversible = Boolean(existsInSnapshot && restoreTo !== undefined)

  return {
    target,
    title: target.key,
    action: existsInSnapshot
      ? `Replace the current contents of ${target.key} with the copy stored in snapshot ${snapshot.label || snapshot.id}.`
      : `The snapshot recorded ${target.key} as missing. DriftWatch can delete the current file to match that state.`,
    current,
    restoreTo: restoreTo ?? '(absent)',
    unifiedDiff: unifiedDiff(current === '(file does not exist)' ? '' : current, restoreTo ?? '', target.key),
    requiresElevation,
    elevationGuidance: requiresElevation ? elevationGuidanceFor(target) : undefined,
    reversible,
    warning: reversible
      ? undefined
      : 'This snapshot does not contain restorable text contents for the selected file.'
  }
}

async function previewEnv(snapshot: Snapshot, target: RollbackTarget): Promise<RollbackPreview> {
  const name = target.key.replace(/^user:/, '')
  const variable = snapshot.categories.environment.variables.find((entry) => entry.scope === 'user' && entry.name === name)
  const current = process.env[name] ?? '(unset)'
  const redacted = Boolean(variable?.redacted)
  return {
    target,
    title: `User environment variable ${name}`,
    action: variable
      ? `Set user environment variable ${name} back to the snapshot value.`
      : `Remove user environment variable ${name} to match the snapshot.`,
    current,
    restoreTo: variable ? variable.value : '(unset)',
    requiresElevation: false,
    reversible: !redacted,
    warning: redacted
      ? 'This value was redacted in the snapshot, so DriftWatch cannot restore the original secret.'
      : platform() === 'linux'
        ? 'On Linux, DriftWatch writes the restored value to ~/.config/driftwatch/environment so new shells can source it.'
        : undefined
  }
}

async function previewUserPath(snapshot: Snapshot, target: RollbackTarget): Promise<RollbackPreview> {
  const restoreTo = snapshot.categories.environment.path.user.join(platform() === 'win32' ? ';' : ':')
  const current = snapshot.categories.environment.path.user.join('\n')
  return {
    target,
    title: 'User PATH',
    action: 'Restore the user PATH entries recorded in the selected snapshot.',
    current: process.env.PATH ?? current,
    restoreTo,
    requiresElevation: false,
    reversible: snapshot.categories.environment.path.user.length > 0,
    warning:
      snapshot.categories.environment.path.user.length === 0
        ? 'The snapshot does not contain user PATH entries.'
        : platform() === 'linux'
          ? 'On Linux, DriftWatch writes the restored PATH to ~/.config/driftwatch/environment.'
          : undefined
  }
}

async function previewStartup(snapshot: Snapshot, target: RollbackTarget): Promise<RollbackPreview> {
  const item = snapshot.categories.startup.items.find((entry) => entry.id === target.key)
  return {
    target,
    title: item?.name || target.key,
    action: item
      ? `Restore startup item "${item.name}" to ${item.enabled ? 'enabled' : 'disabled'} as recorded in the snapshot.`
      : 'The selected startup item is not present in the snapshot.',
    current: 'See current startup collectors',
    restoreTo: item ? `${item.enabled ? 'enabled' : 'disabled'} · ${item.command}` : '(absent)',
    requiresElevation: item?.scope === 'system',
    elevationGuidance: item?.scope === 'system' ? elevationGuidanceFor(target) : undefined,
    reversible: Boolean(item?.reversible),
    warning: item?.reversible ? undefined : 'This startup entry is not marked reversible (system scope or unsupported source).'
  }
}

async function restoreConfig(snapshot: Snapshot, path: string): Promise<void> {
  const file = snapshot.categories.configs.files.find((entry) => entry.path === path)
  const hosts = snapshot.categories.devices.hosts
  const contents = path === hosts.path ? hosts.contents : file?.contents
  const existed = path === hosts.path ? hosts.readable : Boolean(file?.exists)
  if (!existed) {
    if (await pathExists(path)) await unlink(path)
    return
  }
  if (contents === undefined) {
    throw new Error('Snapshot does not contain file contents to restore.')
  }
  await writeTextFile(path, contents)
}

async function restoreEnv(snapshot: Snapshot, key: string): Promise<void> {
  const name = key.replace(/^user:/, '')
  const variable = snapshot.categories.environment.variables.find((entry) => entry.scope === 'user' && entry.name === name)
  if (variable?.redacted) throw new Error('Cannot restore a redacted secret value.')
  await setUserEnv(name, variable?.value)
}

async function restoreUserPath(snapshot: Snapshot): Promise<void> {
  const value = snapshot.categories.environment.path.user.join(platform() === 'win32' ? ';' : ':')
  await setUserEnv('PATH', value)
}

async function restoreStartup(snapshot: Snapshot, id: string): Promise<void> {
  const item = snapshot.categories.startup.items.find((entry) => entry.id === id)
  if (!item) throw new Error('Startup item not found in snapshot.')
  if (!item.reversible) throw new Error('Startup item is not reversible.')

  if (platform() === 'win32' && item.location?.includes('HKCU')) {
    if (item.enabled) {
      await runPowerShell(
        `Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name '${escapePs(item.name)}' -Value '${escapePs(item.command)}'`
      )
    } else {
      await runPowerShell(
        `Remove-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name '${escapePs(item.name)}' -ErrorAction SilentlyContinue`
      )
    }
    return
  }

  if (item.location && (await pathExists(item.location))) {
    if (item.source === 'xdg-autostart') {
      const text = await readTextFile(item.location)
      const next = item.enabled
        ? text.replace(/^Hidden=true$/m, 'Hidden=false').replace(/^X-GNOME-Autostart-enabled=false$/m, 'X-GNOME-Autostart-enabled=true')
        : `${text.trimEnd()}\nHidden=true\n`
      await writeTextFile(item.location, next)
      return
    }
    if (item.source === 'LaunchAgents') {
      await runCommand('launchctl', [item.enabled ? 'load' : 'unload', item.location])
      return
    }
  }

  if (item.source === 'systemd-user') {
    await runCommand('systemctl', ['--user', item.enabled ? 'enable' : 'disable', item.name])
    return
  }

  throw new Error('No supported restore action for this startup item.')
}

async function setUserEnv(name: string, value: string | undefined): Promise<void> {
  if (platform() === 'win32') {
    if (value === undefined) {
      await runPowerShell(`[Environment]::SetEnvironmentVariable('${escapePs(name)}', $null, 'User')`)
    } else {
      await runPowerShell(
        `[Environment]::SetEnvironmentVariable('${escapePs(name)}', '${escapePs(value)}', 'User')`
      )
    }
    return
  }

  if (platform() === 'darwin') {
    if (value === undefined) await runCommand('launchctl', ['unsetenv', name])
    else await runCommand('launchctl', ['setenv', name, value])
    return
  }

  const file = join(homedir(), '.config', 'driftwatch', 'environment')
  let current = ''
  if (await pathExists(file)) current = await readTextFile(file)
  const lines = current
    .split('\n')
    .filter((line) => line && !line.startsWith(`export ${name}=`))
  if (value !== undefined) lines.push(`export ${name}=${JSON.stringify(value)}`)
  await writeTextFile(file, `${lines.join('\n')}\n`)
}

async function canWriteTarget(target: RollbackTarget, preview: RollbackPreview): Promise<boolean> {
  if (target.type !== 'config') return !preview.requiresElevation || isElevated()
  try {
    if (await pathExists(target.key)) {
      const handle = await open(target.key, 'r+')
      await handle.close()
      return true
    }
    return isElevated()
  } catch {
    return false
  }
}

function isElevated(): boolean {
  if (typeof process.getuid === 'function') return process.getuid() === 0
  return false
}

function elevationGuidanceFor(target: RollbackTarget): string {
  if (platform() === 'win32') {
    return `Restoring ${target.key} requires an elevated DriftWatch session. Right-click DriftWatch and choose "Run as administrator", then retry the rollback.`
  }
  if (platform() === 'darwin') {
    return `Restoring ${target.key} requires administrator privileges. Re-launch DriftWatch with sudo or grant Full Disk Access, then retry.`
  }
  return `Restoring ${target.key} requires root privileges. Re-launch with sudo, or copy the previewed contents into the file manually.`
}

async function safeRead(path: string): Promise<string> {
  try {
    return await readTextFile(path)
  } catch (error) {
    return `(unreadable: ${error instanceof Error ? error.message : String(error)})`
  }
}

function escapePs(value: string): string {
  return value.replace(/'/g, "''")
}
