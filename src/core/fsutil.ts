import { access, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, join } from 'node:path'
import { MAX_CONFIG_BYTES, MAX_FOLDER_FILES } from '../shared/constants'
import { sha256 } from './hash'

export async function pathExists(target: string): Promise<boolean> {
  try {
    await access(target, constants.F_OK)
    return true
  } catch {
    return false
  }
}

export async function ensureDir(target: string): Promise<void> {
  await mkdir(target, { recursive: true })
}

export async function readTextFile(target: string): Promise<string> {
  return readFile(target, 'utf8')
}

export async function writeTextFile(target: string, contents: string): Promise<void> {
  await ensureDir(dirname(target))
  await writeFile(target, contents, 'utf8')
}

export function isBinaryBuffer(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.length, 800))
  for (const byte of sample) {
    if (byte === 0) return true
  }
  return false
}

export async function readFileSnapshot(target: string): Promise<{
  exists: boolean
  contents?: string
  hash?: string
  mtime?: string
  size?: number
  truncated?: boolean
  binary?: boolean
  error?: string
}> {
  try {
    const info = await stat(target)
    if (!info.isFile()) {
      return { exists: true, error: 'Not a file' }
    }
    const buffer = await readFile(target)
    if (isBinaryBuffer(buffer)) {
      return {
        exists: true,
        hash: sha256(buffer),
        mtime: info.mtime.toISOString(),
        size: info.size,
        binary: true
      }
    }
    const truncated = buffer.length > MAX_CONFIG_BYTES
    const slice = truncated ? buffer.subarray(0, MAX_CONFIG_BYTES) : buffer
    const contents = slice.toString('utf8')
    return {
      exists: true,
      contents,
      hash: sha256(buffer),
      mtime: info.mtime.toISOString(),
      size: info.size,
      truncated
    }
  } catch (error) {
    const err = error as NodeJS.ErrnoException
    if (err.code === 'ENOENT') return { exists: false }
    return { exists: true, error: err.message }
  }
}

export async function listFilesRecursive(root: string, limit = MAX_FOLDER_FILES): Promise<string[]> {
  const files: string[] = []

  async function walk(current: string): Promise<void> {
    if (files.length >= limit) return
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (files.length >= limit) return
      if (entry.name === '.' || entry.name === '..') continue
      const full = join(current, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue
        await walk(full)
      } else if (entry.isFile()) {
        files.push(full)
      }
    }
  }

  await walk(root)
  return files
}

export async function readJson<T>(target: string, fallback: T): Promise<T> {
  try {
    const raw = await readFile(target, 'utf8')
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export async function writeJson(target: string, value: unknown): Promise<void> {
  await writeTextFile(target, `${JSON.stringify(value, null, 2)}\n`)
}
