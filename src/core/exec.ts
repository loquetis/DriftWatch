import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface CommandResult {
  stdout: string
  stderr: string
  code: number
}

export async function runCommand(
  command: string,
  args: string[] = [],
  options: { timeoutMs?: number; cwd?: string; env?: NodeJS.ProcessEnv } = {}
): Promise<CommandResult> {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      timeout: options.timeoutMs ?? 20000,
      cwd: options.cwd,
      env: options.env ?? process.env,
      maxBuffer: 20 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8'
    })
    return { stdout: stdout ?? '', stderr: stderr ?? '', code: 0 }
  } catch (error) {
    const err = error as {
      stdout?: string
      stderr?: string
      code?: number | string
      message?: string
    }
    return {
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? err.message ?? String(error),
      code: typeof err.code === 'number' ? err.code : 1
    }
  }
}

export async function runPowerShell(script: string, timeoutMs = 25000): Promise<CommandResult> {
  return runCommand(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { timeoutMs }
  )
}

export async function commandExists(command: string): Promise<boolean> {
  const probe = process.platform === 'win32' ? 'where' : 'which'
  const result = await runCommand(probe, [command], { timeoutMs: 4000 })
  return result.code === 0 && result.stdout.trim().length > 0
}
