import { readdir } from 'node:fs/promises'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'
import type { StartupItem, StartupSnapshot } from '../../shared/types'
import { runCommand, runPowerShell } from '../exec'
import { pathExists, readTextFile } from '../fsutil'

function item(partial: Omit<StartupItem, 'id'> & { id?: string }): StartupItem {
  return {
    id: partial.id ?? `${partial.source}:${partial.scope}:${partial.name}:${partial.location ?? partial.command}`,
    ...partial
  }
}

async function listDirFiles(dir: string): Promise<string[]> {
  if (!(await pathExists(dir))) return []
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries.filter((entry) => entry.isFile() || entry.isSymbolicLink()).map((entry) => join(dir, entry.name))
  } catch {
    return []
  }
}

async function collectWindows(): Promise<StartupSnapshot> {
  const items: StartupItem[] = []
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
function Read-RunKey($path, $scope) {
  $items = @()
  $key = Get-Item $path -ErrorAction SilentlyContinue
  if (-not $key) { return $items }
  foreach ($name in $key.GetValueNames()) {
    $items += [pscustomobject]@{
      name = $name
      command = [string]$key.GetValue($name)
      source = $path
      scope = $scope
      enabled = $true
      location = $path
    }
  }
  return $items
}
$run = @()
$run += Read-RunKey 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' 'user'
$run += Read-RunKey 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce' 'user'
$run += Read-RunKey 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' 'system'
$run += Read-RunKey 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce' 'system'
$run += Read-RunKey 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run' 'system'
$startupFolders = @(
  @{ path = [Environment]::GetFolderPath('Startup'); scope = 'user' },
  @{ path = [Environment]::GetFolderPath('CommonStartup'); scope = 'system' }
)
$folderItems = @()
foreach ($folder in $startupFolders) {
  if (-not $folder.path) { continue }
  Get-ChildItem -LiteralPath $folder.path -Force -ErrorAction SilentlyContinue | ForEach-Object {
    $folderItems += [pscustomobject]@{
      name = $_.Name
      command = $_.FullName
      source = 'startup-folder'
      scope = $folder.scope
      enabled = $true
      location = $_.FullName
    }
  }
}
$tasks = @()
Get-ScheduledTask -ErrorAction SilentlyContinue | ForEach-Object {
  $action = ($_.Actions | Select-Object -First 1)
  $cmd = ''
  if ($action) { $cmd = (($action.Execute, $action.Arguments) -join ' ').Trim() }
  $tasks += [pscustomobject]@{
    name = $_.TaskName
    command = $cmd
    source = 'scheduled-task'
    scope = if ($_.TaskPath -like '\\Microsoft*') { 'system' } else { 'user' }
    enabled = ($_.State -ne 'Disabled')
    location = ($_.TaskPath + $_.TaskName)
  }
}
@{ run = $run; folders = $folderItems; tasks = $tasks } | ConvertTo-Json -Compress -Depth 5
`
  const result = await runPowerShell(script, 35000)
  try {
    const parsed = JSON.parse(result.stdout || '{}') as {
      run?: Array<Record<string, unknown>>
      folders?: Array<Record<string, unknown>>
      tasks?: Array<Record<string, unknown>>
    }
    for (const group of [parsed.run ?? [], parsed.folders ?? [], parsed.tasks ?? []]) {
      const list = Array.isArray(group) ? group : [group]
      for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue
        const scope = entry.scope === 'system' ? 'system' : 'user'
        items.push(
          item({
            name: String(entry.name ?? 'unknown'),
            source: String(entry.source ?? 'windows'),
            command: String(entry.command ?? ''),
            enabled: Boolean(entry.enabled),
            location: entry.location ? String(entry.location) : undefined,
            scope,
            reversible: scope === 'user' && String(entry.source ?? '').includes('HKCU')
          })
        )
      }
    }
  } catch {
    // Keep whatever we parsed; collectorErrors handled by caller if empty and stderr present.
  }
  return { items }
}

async function parsePlistLabel(filePath: string): Promise<{ label: string; command: string; enabled: boolean }> {
  const text = await readTextFile(filePath)
  const label = text.match(/<key>Label<\/key>\s*<string>([^<]+)<\/string>/)?.[1] ?? filePath
  const program = text.match(/<key>Program<\/key>\s*<string>([^<]+)<\/string>/)?.[1]
  const args = [...text.matchAll(/<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/g)]
    .flatMap((match) => [...match[1].matchAll(/<string>([^<]*)<\/string>/g)].map((itemMatch) => itemMatch[1]))
  const disabled = /<key>Disabled<\/key>\s*<true\s*\/>/.test(text)
  return {
    label,
    command: program || args.join(' ') || filePath,
    enabled: !disabled
  }
}

async function collectMac(): Promise<StartupSnapshot> {
  const items: StartupItem[] = []
  const dirs: Array<{ dir: string; scope: 'user' | 'system'; source: string; reversible: boolean }> = [
    { dir: join(homedir(), 'Library', 'LaunchAgents'), scope: 'user', source: 'LaunchAgents', reversible: true },
    { dir: '/Library/LaunchAgents', scope: 'system', source: 'LaunchAgents', reversible: false },
    { dir: '/Library/LaunchDaemons', scope: 'system', source: 'LaunchDaemons', reversible: false }
  ]
  for (const entry of dirs) {
    for (const file of await listDirFiles(entry.dir)) {
      if (!file.endsWith('.plist')) continue
      try {
        const parsed = await parsePlistLabel(file)
        items.push(
          item({
            name: parsed.label,
            source: entry.source,
            command: parsed.command,
            enabled: parsed.enabled,
            location: file,
            scope: entry.scope,
            reversible: entry.reversible
          })
        )
      } catch {
        items.push(
          item({
            name: file,
            source: entry.source,
            command: file,
            enabled: true,
            location: file,
            scope: entry.scope,
            reversible: false
          })
        )
      }
    }
  }

  const login = await runCommand('osascript', [
    '-e',
    'tell application "System Events" to get the name of every login item'
  ])
  if (login.code === 0 && login.stdout.trim()) {
    for (const name of login.stdout.split(',').map((part) => part.trim()).filter(Boolean)) {
      items.push(
        item({
          name,
          source: 'Login Items',
          command: name,
          enabled: true,
          scope: 'user',
          reversible: true
        })
      )
    }
  }

  const dump = await runCommand('launchctl', ['list'], { timeoutMs: 8000 })
  if (dump.code === 0) {
    for (const line of dump.stdout.split('\n').slice(1)) {
      const parts = line.trim().split(/\s+/)
      if (parts.length < 3) continue
      const label = parts.slice(2).join(' ')
      if (items.some((existing) => existing.name === label)) continue
      if (label.startsWith('com.apple.')) continue
      items.push(
        item({
          name: label,
          source: 'launchctl',
          command: label,
          enabled: parts[0] !== '-',
          scope: 'user',
          reversible: false
        })
      )
    }
  }

  return { items }
}

async function collectLinux(): Promise<StartupSnapshot> {
  const items: StartupItem[] = []
  const autostartDirs = [
    { dir: join(homedir(), '.config', 'autostart'), scope: 'user' as const, reversible: true },
    { dir: '/etc/xdg/autostart', scope: 'system' as const, reversible: false }
  ]
  for (const entry of autostartDirs) {
    for (const file of await listDirFiles(entry.dir)) {
      if (!file.endsWith('.desktop')) continue
      const text = await readTextFile(file)
      const name = text.match(/^Name=(.*)$/m)?.[1] ?? file
      const command = text.match(/^Exec=(.*)$/m)?.[1] ?? file
      const hidden = /^Hidden=true$/m.test(text) || /^X-GNOME-Autostart-enabled=false$/m.test(text)
      items.push(
        item({
          name,
          source: 'xdg-autostart',
          command,
          enabled: !hidden,
          location: file,
          scope: entry.scope,
          reversible: entry.reversible
        })
      )
    }
  }

  const systemd = await runCommand('systemctl', ['--user', 'list-unit-files', '--type=service', '--no-pager', '--no-legend'])
  if (systemd.code === 0) {
    for (const line of systemd.stdout.split('\n')) {
      const parts = line.trim().split(/\s+/)
      if (parts.length < 2) continue
      items.push(
        item({
          name: parts[0],
          source: 'systemd-user',
          command: parts[0],
          enabled: parts[1] === 'enabled',
          scope: 'user',
          reversible: true
        })
      )
    }
  }

  const cron = await runCommand('crontab', ['-l'])
  if (cron.code === 0) {
    for (const line of cron.stdout.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      items.push(
        item({
          name: trimmed.slice(0, 80),
          source: 'crontab',
          command: trimmed,
          enabled: true,
          scope: 'user',
          reversible: true
        })
      )
    }
  }

  return { items }
}

export async function collectStartup(): Promise<StartupSnapshot> {
  if (platform() === 'win32') return collectWindows()
  if (platform() === 'darwin') return collectMac()
  return collectLinux()
}
