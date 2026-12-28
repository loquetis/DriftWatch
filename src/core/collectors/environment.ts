import { readdir } from 'node:fs/promises'
import { platform } from 'node:os'
import { join } from 'node:path'
import type { EnvironmentSnapshot, EnvVariable } from '../../shared/types'
import { runCommand, runPowerShell } from '../exec'
import { readTextFile, pathExists } from '../fsutil'
import { homeDir } from '../paths'
import { redactValue } from '../redact'

function splitPath(value: string | undefined): string[] {
  if (!value) return []
  const sep = platform() === 'win32' ? ';' : ':'
  return value
    .split(sep)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function toVariables(
  vars: Record<string, string>,
  scope: EnvVariable['scope'],
  redactSecrets: boolean
): EnvVariable[] {
  return Object.keys(vars)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const redacted = redactValue(name, vars[name] ?? '', redactSecrets)
      return { name, value: redacted.value, scope, redacted: redacted.redacted }
    })
}

async function collectWindows(redactSecrets: boolean): Promise<EnvironmentSnapshot> {
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$userPath = [Environment]::GetEnvironmentVariable('PATH','User')
$machinePath = [Environment]::GetEnvironmentVariable('PATH','Machine')
$userVars = [Environment]::GetEnvironmentVariables('User')
$machineVars = [Environment]::GetEnvironmentVariables('Machine')
function Convert-Vars($table) {
  $out = @{}
  foreach ($key in $table.Keys) { $out[$key] = [string]$table[$key] }
  return $out
}
@{
  userPath = $userPath
  machinePath = $machinePath
  user = Convert-Vars $userVars
  machine = Convert-Vars $machineVars
} | ConvertTo-Json -Compress -Depth 4
`
  const result = await runPowerShell(script)
  let parsed: {
    userPath?: string
    machinePath?: string
    user?: Record<string, string>
    machine?: Record<string, string>
  } = {}
  try {
    parsed = JSON.parse(result.stdout || '{}') as typeof parsed
  } catch {
    parsed = {}
  }

  const processVars: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') processVars[key] = value
  }

  return {
    path: {
      process: splitPath(process.env.PATH || process.env.Path),
      user: splitPath(parsed.userPath),
      system: splitPath(parsed.machinePath)
    },
    variables: [
      ...toVariables(parsed.user ?? {}, 'user', redactSecrets),
      ...toVariables(parsed.machine ?? {}, 'system', redactSecrets),
      ...toVariables(processVars, 'process', redactSecrets)
    ]
  }
}

async function readUnixPathFiles(): Promise<{ user: string[]; system: string[] }> {
  const system: string[] = []
  const user: string[] = []
  const systemFiles = ['/etc/paths', '/etc/environment']
  for (const file of systemFiles) {
    if (!(await pathExists(file))) continue
    const text = await readTextFile(file)
    if (file === '/etc/paths') {
      system.push(...text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
    } else {
      const match = text.match(/^PATH=(.*)$/m)
      if (match) system.push(...splitPath(match[1].replace(/^"|"$/g, '')))
    }
  }
  const pathsDir = '/etc/paths.d'
  if (await pathExists(pathsDir)) {
    const entries = await readdir(pathsDir)
    for (const entry of entries) {
      const text = await readTextFile(join(pathsDir, entry))
      system.push(...text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
    }
  }

  const home = homeDir()
  for (const file of ['.zprofile', '.zshrc', '.bash_profile', '.bashrc', '.profile']) {
    const full = join(home, file)
    if (!(await pathExists(full))) continue
    const text = await readTextFile(full)
    const matches = text.matchAll(/(?:^|\n)\s*(?:export\s+)?PATH=["']?([^"'\n]+)/g)
    for (const match of matches) {
      user.push(...splitPath(match[1].replace(/\$PATH/g, '').replace(/\$\{PATH\}/g, '')))
    }
  }

  return {
    user: unique(user),
    system: unique(system)
  }
}

function unique(values: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    if (!value || seen.has(value)) continue
    seen.add(value)
    out.push(value)
  }
  return out
}

async function collectUnix(redactSecrets: boolean): Promise<EnvironmentSnapshot> {
  const files = await readUnixPathFiles()
  const processVars: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') processVars[key] = value
  }

  let userVars: Record<string, string> = {}
  if (platform() === 'darwin') {
    const launch = await runCommand('launchctl', ['print', `gui/${process.getuid?.() ?? 501}`], { timeoutMs: 8000 })
    const envBlock = launch.stdout.split('environment = {')[1]?.split('}')[0] ?? ''
    for (const line of envBlock.split('\n')) {
      const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=>\s*(.*)$/)
      if (match) userVars[match[1]] = match[2].trim()
    }
  }

  const shell = await runCommand(process.env.SHELL || '/bin/bash', ['-lc', 'env'], { timeoutMs: 8000 })
  if (shell.code === 0) {
    for (const line of shell.stdout.split('\n')) {
      const idx = line.indexOf('=')
      if (idx > 0) userVars[line.slice(0, idx)] = line.slice(idx + 1)
    }
  }

  return {
    path: {
      process: splitPath(process.env.PATH),
      user: files.user.length ? files.user : splitPath(userVars.PATH || process.env.PATH),
      system: files.system.length ? files.system : splitPath(process.env.PATH)
    },
    variables: [
      ...toVariables(userVars, 'user', redactSecrets),
      ...toVariables(processVars, 'process', redactSecrets)
    ]
  }
}

export async function collectEnvironment(redactSecrets = true): Promise<EnvironmentSnapshot> {
  if (platform() === 'win32') return collectWindows(redactSecrets)
  return collectUnix(redactSecrets)
}
