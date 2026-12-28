import { homedir, platform } from 'node:os'
import { join } from 'node:path'

export function homeDir(): string {
  return homedir()
}

export function hostsFilePath(): string {
  if (platform() === 'win32') {
    const root = process.env.SystemRoot || 'C:\\Windows'
    return join(root, 'System32', 'drivers', 'etc', 'hosts')
  }
  return '/etc/hosts'
}

export function vscodeSettingsPath(): string {
  if (platform() === 'win32') {
    return join(process.env.APPDATA || join(homeDir(), 'AppData', 'Roaming'), 'Code', 'User', 'settings.json')
  }
  if (platform() === 'darwin') {
    return join(homeDir(), 'Library', 'Application Support', 'Code', 'User', 'settings.json')
  }
  return join(homeDir(), '.config', 'Code', 'User', 'settings.json')
}

export function defaultWatchedPaths(): string[] {
  const home = homeDir()
  const paths = [
    join(home, '.gitconfig'),
    join(home, '.npmrc'),
    join(home, '.ssh', 'config'),
    vscodeSettingsPath(),
    hostsFilePath()
  ]
  if (platform() === 'win32') {
    paths.push(join(home, 'Documents', 'PowerShell', 'Microsoft.PowerShell_profile.ps1'))
    paths.push(join(home, 'Documents', 'WindowsPowerShell', 'Microsoft.PowerShell_profile.ps1'))
  } else {
    paths.push(join(home, '.zshrc'))
    paths.push(join(home, '.bashrc'))
    paths.push(join(home, '.profile'))
  }
  return paths
}

export function isProbablyElevatedPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase()
  if (normalized.endsWith('/etc/hosts') || normalized.endsWith('/drivers/etc/hosts')) return true
  if (normalized.startsWith('/etc/')) return true
  if (normalized.includes('/windows/system32/')) return true
  if (normalized.startsWith('/library/launchdaemons')) return true
  if (normalized.includes('/program files')) return true
  return false
}

export function expandHome(input: string): string {
  if (input === '~') return homeDir()
  if (input.startsWith('~/') || input.startsWith('~\\')) {
    return join(homeDir(), input.slice(2))
  }
  return input
}
