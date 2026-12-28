import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { collectAll } from '../src/core/collectors'
import { SettingsStore } from '../src/core/settings'
import { SnapshotService } from '../src/core/snapshot'
import { SnapshotStore } from '../src/core/store'

describe('linux fallback collectors', () => {
  it('captures a structured snapshot with PATH, devices, and watched configs', async () => {
    const collected = await collectAll({
      redactSecrets: true,
      watchedPaths: [{ path: '/etc/hosts', enabled: true }]
    })

    expect(collected.categories.environment.path.process.length).toBeGreaterThan(0)
    expect(collected.categories.devices.hosts.path).toBeTruthy()
    expect(collected.categories.configs.files.some((file) => file.path === '/etc/hosts')).toBe(true)
    expect(Array.isArray(collected.categories.startup.items)).toBe(true)
    expect(Array.isArray(collected.categories.apps.items)).toBe(true)
  })

  it('persists an on-demand snapshot through the snapshot service', async () => {
    const root = await mkdtemp(join(tmpdir(), 'driftwatch-snap-'))
    const store = new SnapshotStore(root)
    const settings = new SettingsStore(root)
    await settings.save({
      schedule: 'off',
      redactSecrets: true,
      watchedPaths: [{ path: '/etc/hosts', enabled: true }]
    })
    const service = new SnapshotService(store, settings)
    const snapshot = await service.takeSnapshot({ label: 'Before GPU driver update', notes: 'lab box' })
    expect(snapshot.label).toBe('Before GPU driver update')
    expect((await store.list()).length).toBe(1)
  })
})
