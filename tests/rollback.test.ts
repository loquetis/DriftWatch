import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RollbackService } from '../src/core/rollback'
import { SettingsStore } from '../src/core/settings'
import { SnapshotService } from '../src/core/snapshot'
import { SnapshotStore } from '../src/core/store'
import { makeSnapshot } from './helpers'

describe('safe config-file rollback', () => {
  it('previews the restore, takes a pre-rollback safety snapshot, and restores file contents', async () => {
    const root = await mkdtemp(join(tmpdir(), 'driftwatch-'))
    const configPath = join(root, 'settings.json')
    await writeFile(configPath, '{\n  "theme": "light"\n}\n', 'utf8')

    const store = new SnapshotStore(join(root, 'data'))
    const settings = new SettingsStore(join(root, 'data'))
    await settings.save({
      schedule: 'off',
      redactSecrets: true,
      watchedPaths: [{ path: configPath, enabled: true }]
    })
    const snapshots = new SnapshotService(store, settings)
    const rollback = new RollbackService(store, snapshots)

    const baseline = makeSnapshot({
      id: 'baseline',
      createdAt: '2026-04-01T12:00:00.000Z',
      label: 'Known good',
      categories: {
        environment: makeSnapshot({ id: 'x', createdAt: '2026-04-01T12:00:00.000Z' }).categories.environment,
        startup: { items: [] },
        apps: { items: [] },
        devices: makeSnapshot({ id: 'x', createdAt: '2026-04-01T12:00:00.000Z' }).categories.devices,
        configs: {
          files: [
            {
              path: configPath,
              exists: true,
              hash: 'good',
              contents: '{\n  "theme": "light"\n}\n'
            }
          ]
        }
      }
    })
    await store.save(baseline)

    await writeFile(configPath, '{\n  "theme": "dark"\n}\n', 'utf8')

    const preview = await rollback.preview({ type: 'config', snapshotId: 'baseline', key: configPath })
    expect(preview.reversible).toBe(true)
    expect(preview.current).toContain('"theme": "dark"')
    expect(preview.restoreTo).toContain('"theme": "light"')
    expect(preview.unifiedDiff).toContain('-  "theme": "dark"')
    expect(preview.action).toContain(configPath)

    const result = await rollback.execute({ type: 'config', snapshotId: 'baseline', key: configPath })
    expect(result.ok).toBe(true)
    expect(result.safetySnapshotId).toBeTruthy()

    const restored = await readFile(configPath, 'utf8')
    expect(restored).toBe('{\n  "theme": "light"\n}\n')

    const safety = await store.get(result.safetySnapshotId!)
    expect(safety.trigger).toBe('pre-rollback')
    expect(safety.label).toBe('Pre-rollback safety snapshot')
    const watched = safety.categories.configs.files.find((file) => file.path === configPath)
    expect(watched?.contents).toContain('"theme": "dark"')
  })
})
