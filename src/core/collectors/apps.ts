import { readdir } from 'node:fs/promises'
import { platform } from 'node:os'
import { join } from 'node:path'
import type { AppsSnapshot, InstalledApp } from '../../shared/types'
import { runCommand, runPowerShell } from '../exec'
import { pathExists, readTextFile } from '../fsutil'

function app(partial: Omit<InstalledApp, 'id'> & { id?: string }): InstalledApp {
  return {
    id: partial.id ?? `${partial.kind}:${partial.name}:${partial.version}`,
    ...partial
  }
}

async function collectWindows(): Promise<AppsSnapshot> {
  const items: InstalledApp[] = []
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$apps = @()
$paths = @(
  'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
Get-ItemProperty $paths | Where-Object { $_.DisplayName } | ForEach-Object {
  $apps += [pscustomobject]@{
    name = [string]$_.DisplayName
    version = [string]$_.DisplayVersion
    publisher = [string]$_.Publisher
    installDate = [string]$_.InstallDate
    kind = 'app'
  }
}
$updates = @()
Get-HotFix | ForEach-Object {
  $updates += [pscustomobject]@{
    name = [string]$_.HotFixID
    version = [string]$_.Description
    publisher = 'Microsoft'
    installDate = [string]$_.InstalledOn
    kind = 'update'
  }
}
$drivers = @()
Get-CimInstance Win32_PnPSignedDriver | Where-Object { $_.DeviceName -and $_.DriverVersion } | Select-Object -First 400 | ForEach-Object {
  $drivers += [pscustomobject]@{
    name = [string]$_.DeviceName
    version = [string]$_.DriverVersion
    publisher = [string]$_.Manufacturer
    installDate = [string]$_.DriverDate
    kind = 'driver'
  }
}
@{ apps = $apps; updates = $updates; drivers = $drivers } | ConvertTo-Json -Compress -Depth 4
`
  const result = await runPowerShell(script, 45000)
  try {
    const parsed = JSON.parse(result.stdout || '{}') as Record<string, Array<Record<string, string>> | Record<string, string>>
    for (const key of ['apps', 'updates', 'drivers']) {
      const group = parsed[key]
      const list = Array.isArray(group) ? group : group ? [group] : []
      for (const entry of list) {
        if (!entry?.name) continue
        items.push(
          app({
            name: entry.name,
            version: entry.version || 'unknown',
            publisher: entry.publisher || undefined,
            installDate: entry.installDate || undefined,
            kind: (entry.kind as InstalledApp['kind']) || 'app'
          })
        )
      }
    }
  } catch {
    // ignore parse errors
  }
  return { items }
}

async function collectMac(): Promise<AppsSnapshot> {
  const items: InstalledApp[] = []
  const profiler = await runCommand('system_profiler', ['SPApplicationsDataType', '-json'], { timeoutMs: 40000 })
  if (profiler.code === 0) {
    try {
      const parsed = JSON.parse(profiler.stdout) as {
        SPApplicationsDataType?: Array<{ _name?: string; version?: string; obtained_from?: string; lastModified?: string; path?: string }>
      }
      for (const entry of parsed.SPApplicationsDataType ?? []) {
        if (!entry._name) continue
        items.push(
          app({
            name: entry._name,
            version: entry.version || 'unknown',
            publisher: entry.obtained_from,
            installDate: entry.lastModified,
            kind: 'app'
          })
        )
      }
    } catch {
      // fall through to /Applications listing
    }
  }

  if (items.length === 0 && (await pathExists('/Applications'))) {
    const entries = await readdir('/Applications')
    for (const name of entries.filter((entry) => entry.endsWith('.app'))) {
      items.push(app({ name: name.replace(/\.app$/, ''), version: 'unknown', kind: 'app' }))
    }
  }

  const history = await runCommand('softwareupdate', ['--history'], { timeoutMs: 20000 })
  if (history.code === 0) {
    for (const line of history.stdout.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('Display Name') || trimmed.startsWith('----')) continue
      const parts = trimmed.split(/\s{2,}/)
      if (parts.length >= 2) {
        items.push(
          app({
            name: parts[0],
            version: parts[1] || 'unknown',
            installDate: parts[2],
            kind: 'update'
          })
        )
      }
    }
  }

  const displays = await runCommand('system_profiler', ['SPDisplaysDataType', '-json'], { timeoutMs: 15000 })
  if (displays.code === 0) {
    try {
      const parsed = JSON.parse(displays.stdout) as { SPDisplaysDataType?: Array<Record<string, string>> }
      for (const gpu of parsed.SPDisplaysDataType ?? []) {
        items.push(
          app({
            name: gpu._name || gpu.sppci_model || 'GPU',
            version: gpu.spdisplays_gmux_version || gpu['spdisplays_mtlgpufamilysupport'] || gpu.sppci_device_type || 'unknown',
            publisher: gpu.sppci_vendor,
            kind: 'driver'
          })
        )
      }
    } catch {
      // ignore
    }
  }

  return { items }
}

async function collectLinux(): Promise<AppsSnapshot> {
  const items: InstalledApp[] = []
  const dpkg = await runCommand('dpkg-query', ['-W', '-f=${Package}\t${Version}\t${Status}\n'], { timeoutMs: 20000 })
  if (dpkg.code === 0) {
    for (const line of dpkg.stdout.split('\n')) {
      const [name, version, status] = line.split('\t')
      if (!name || !status?.includes('installed')) continue
      items.push(app({ name, version: version || 'unknown', kind: 'app' }))
    }
  } else {
    const rpm = await runCommand('rpm', ['-qa', '--qf', '%{NAME}\t%{VERSION}-%{RELEASE}\n'], { timeoutMs: 20000 })
    if (rpm.code === 0) {
      for (const line of rpm.stdout.split('\n')) {
        const [name, version] = line.split('\t')
        if (!name) continue
        items.push(app({ name, version: version || 'unknown', kind: 'app' }))
      }
    }
  }

  if (await pathExists('/var/log/apt/history.log')) {
    const log = await readTextFile('/var/log/apt/history.log')
    const blocks = log.split('\n\n').slice(-12)
    for (const block of blocks) {
      const start = block.match(/^Start-Date:\s*(.*)$/m)?.[1]
      const upgrade = block.match(/^Upgrade:\s*(.*)$/m)?.[1]
      if (upgrade) {
        items.push(app({ name: 'apt upgrade', version: start || 'recent', installDate: start, kind: 'update' }))
      }
    }
  }

  const lspci = await runCommand('lspci', ['-nnk'], { timeoutMs: 8000 })
  if (lspci.code === 0) {
    let current = ''
    for (const line of lspci.stdout.split('\n')) {
      if (/^[0-9a-f:.]+ /.test(line)) current = line.replace(/^[0-9a-f:.]+\s+/, '')
      const driver = line.match(/Kernel driver in use:\s*(.*)$/)
      if (driver && current) {
        items.push(app({ name: current, version: driver[1], kind: 'driver' }))
      }
    }
  }

  const modulesDir = '/usr/lib/modules'
  if (await pathExists(modulesDir)) {
    const kernels = await readdir(modulesDir)
    for (const kernel of kernels.slice(-5)) {
      items.push(app({ name: `kernel ${kernel}`, version: kernel, kind: 'update', publisher: join(modulesDir, kernel) }))
    }
  }

  return { items }
}

export async function collectApps(): Promise<AppsSnapshot> {
  if (platform() === 'win32') return collectWindows()
  if (platform() === 'darwin') return collectMac()
  return collectLinux()
}
