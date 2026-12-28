import { stat } from 'node:fs/promises'
import type { ConfigFileSnapshot, ConfigsSnapshot, WatchedPath } from '../../shared/types'
import { listFilesRecursive, pathExists, readFileSnapshot } from '../fsutil'
import { expandHome } from '../paths'

async function snapshotFile(path: string): Promise<ConfigFileSnapshot> {
  const snapshot = await readFileSnapshot(path)
  if (!snapshot.exists) {
    return { path, exists: false }
  }
  const contents = snapshot.contents
  return {
    path,
    exists: true,
    hash: snapshot.hash,
    contents,
    mtime: snapshot.mtime,
    size: snapshot.size,
    truncated: snapshot.truncated,
    binary: snapshot.binary,
    error: snapshot.error
  }
}

export async function collectConfigs(watched: WatchedPath[], _redactSecrets = true): Promise<ConfigsSnapshot> {
  void _redactSecrets
  const files: ConfigFileSnapshot[] = []
  const seen = new Set<string>()

  for (const entry of watched.filter((item) => item.enabled)) {
    const resolved = expandHome(entry.path)
    if (seen.has(resolved)) continue
    seen.add(resolved)

    if (!(await pathExists(resolved))) {
      files.push({ path: resolved, exists: false })
      continue
    }

    const info = await stat(resolved)
    if (info.isDirectory()) {
      const children = await listFilesRecursive(resolved)
      if (children.length === 0) {
        files.push({ path: resolved, exists: true, size: 0 })
      }
      for (const child of children) {
        files.push(await snapshotFile(child))
      }
    } else {
      files.push(await snapshotFile(resolved))
    }
  }

  files.sort((a, b) => a.path.localeCompare(b.path))
  return { files }
}
