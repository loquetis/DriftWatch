import { hostname, platform } from 'node:os'
import { randomUUID } from 'node:crypto'
import type { Snapshot, SnapshotTrigger } from '../shared/types'
import { collectAll } from './collectors'
import { SettingsStore } from './settings'
import { SnapshotStore } from './store'

export interface TakeSnapshotInput {
  label?: string
  notes?: string
  trigger?: SnapshotTrigger
}

export class SnapshotService {
  constructor(
    private readonly store: SnapshotStore,
    private readonly settings: SettingsStore
  ) {}

  async takeSnapshot(input: TakeSnapshotInput = {}): Promise<Snapshot> {
    const settings = await this.settings.load()
    const collected = await collectAll({
      redactSecrets: settings.redactSecrets,
      watchedPaths: settings.watchedPaths
    })
    const snapshot: Snapshot = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      label: input.label?.trim() || undefined,
      notes: input.notes?.trim() || undefined,
      trigger: input.trigger ?? 'manual',
      platform: platform(),
      hostname: hostname(),
      categories: collected.categories,
      collectorErrors: collected.collectorErrors
    }
    await this.store.save(snapshot)
    return snapshot
  }
}

export function scheduleDue(schedule: 'off' | 'hourly' | 'daily', lastScheduledAt?: string, now = Date.now()): boolean {
  if (schedule === 'off') return false
  if (!lastScheduledAt) return true
  const last = Date.parse(lastScheduledAt)
  if (Number.isNaN(last)) return true
  const interval = schedule === 'hourly' ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000
  return now - last >= interval
}
