import { readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { Snapshot, SnapshotCategory, SnapshotSummary } from '../shared/types'
import { ensureDir, pathExists, readJson, writeJson } from './fsutil'

function categoryCounts(snapshot: Snapshot): Record<SnapshotCategory, number> {
  return {
    environment:
      snapshot.categories.environment.path.process.length +
      snapshot.categories.environment.path.user.length +
      snapshot.categories.environment.path.system.length +
      snapshot.categories.environment.variables.length,
    startup: snapshot.categories.startup.items.length,
    apps: snapshot.categories.apps.items.length,
    devices:
      snapshot.categories.devices.audio.length +
      snapshot.categories.devices.adapters.length +
      snapshot.categories.devices.dnsServers.length +
      2,
    configs: snapshot.categories.configs.files.length
  }
}

export function toSummary(snapshot: Snapshot): SnapshotSummary {
  return {
    id: snapshot.id,
    createdAt: snapshot.createdAt,
    label: snapshot.label,
    notes: snapshot.notes,
    trigger: snapshot.trigger,
    platform: snapshot.platform,
    hostname: snapshot.hostname,
    collectorErrors: snapshot.collectorErrors,
    categoryCounts: categoryCounts(snapshot)
  }
}

export class SnapshotStore {
  constructor(private readonly rootDir: string) {}

  snapshotsDir(): string {
    return join(this.rootDir, 'snapshots')
  }

  snapshotPath(id: string): string {
    return join(this.snapshotsDir(), `${id}.json`)
  }

  async init(): Promise<void> {
    await ensureDir(this.snapshotsDir())
  }

  async save(snapshot: Snapshot): Promise<void> {
    await this.init()
    await writeJson(this.snapshotPath(snapshot.id), snapshot)
  }

  async get(id: string): Promise<Snapshot> {
    const path = this.snapshotPath(id)
    if (!(await pathExists(path))) {
      throw new Error(`Snapshot not found: ${id}`)
    }
    return readJson<Snapshot>(path, null as unknown as Snapshot)
  }

  async list(): Promise<Snapshot[]> {
    await this.init()
    const entries = await readdir(this.snapshotsDir())
    const snapshots: Snapshot[] = []
    for (const entry of entries) {
      if (!entry.endsWith('.json')) continue
      const snapshot = await readJson<Snapshot | null>(join(this.snapshotsDir(), entry), null)
      if (snapshot?.id) snapshots.push(snapshot)
    }
    snapshots.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    return snapshots
  }

  async listSummaries(): Promise<SnapshotSummary[]> {
    const snapshots = await this.list()
    return snapshots.map(toSummary)
  }

  async delete(id: string): Promise<void> {
    const path = this.snapshotPath(id)
    if (await pathExists(path)) await unlink(path)
  }
}
