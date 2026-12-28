import { join } from 'node:path'
import type { AppSettings, WatchedPath } from '../shared/types'
import { readJson, writeJson } from './fsutil'
import { defaultWatchedPaths } from './paths'

export function defaultSettings(): AppSettings {
  return {
    schedule: 'daily',
    redactSecrets: true,
    watchedPaths: defaultWatchedPaths().map((path) => ({ path, enabled: true }))
  }
}

export class SettingsStore {
  constructor(private readonly rootDir: string) {}

  filePath(): string {
    return join(this.rootDir, 'settings.json')
  }

  async load(): Promise<AppSettings> {
    const fallback = defaultSettings()
    const loaded = await readJson<Partial<AppSettings>>(this.filePath(), {})
    return {
      schedule: loaded.schedule ?? fallback.schedule,
      redactSecrets: loaded.redactSecrets ?? fallback.redactSecrets,
      watchedPaths: normalizeWatched(loaded.watchedPaths ?? fallback.watchedPaths),
      lastScheduledAt: loaded.lastScheduledAt
    }
  }

  async save(settings: AppSettings): Promise<AppSettings> {
    const next = {
      ...settings,
      watchedPaths: normalizeWatched(settings.watchedPaths)
    }
    await writeJson(this.filePath(), next)
    return next
  }

  async update(patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.load()
    return this.save({ ...current, ...patch })
  }
}

function normalizeWatched(paths: WatchedPath[]): WatchedPath[] {
  const seen = new Set<string>()
  const out: WatchedPath[] = []
  for (const entry of paths) {
    const path = entry.path.trim()
    if (!path || seen.has(path)) continue
    seen.add(path)
    out.push({ path, enabled: entry.enabled !== false })
  }
  return out
}
