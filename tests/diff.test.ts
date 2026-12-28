import { describe, expect, it } from 'vitest'
import { diffSnapshots, filterDiff, searchSnapshots } from '../src/core/diff'
import { redactValue, redactConfigContents, redactSecretsInText } from '../src/core/redact'
import { redactDiffForDisplay } from '../src/core/display'
import { unifiedDiff } from '../src/core/unifiedDiff'
import { makeSnapshot } from './helpers'

describe('snapshot diff engine', () => {
  it('detects added, removed, and modified entries across every category', () => {
    const before = makeSnapshot({ id: 'a', createdAt: '2026-01-01T10:00:00.000Z' })
    const after = makeSnapshot({
      id: 'b',
      createdAt: '2026-01-02T10:00:00.000Z',
      categories: {
        environment: {
          path: {
            process: ['/usr/bin', '/bin', '/opt/new/bin'],
            user: ['/usr/bin'],
            system: ['/usr/bin', '/bin']
          },
          variables: [
            { name: 'EDITOR', value: 'nvim', scope: 'user', redacted: false },
            { name: 'API_TOKEN', value: '••••••••', scope: 'user', redacted: true },
            { name: 'NEW_FLAG', value: '1', scope: 'user', redacted: false }
          ]
        },
        startup: {
          items: [
            {
              id: 'xdg:user:sync',
              name: 'sync-agent',
              source: 'xdg-autostart',
              command: '/usr/bin/sync-agent --verbose',
              enabled: true,
              scope: 'user',
              reversible: true
            },
            {
              id: 'xdg:user:new',
              name: 'new-agent',
              source: 'xdg-autostart',
              command: '/usr/bin/new-agent',
              enabled: true,
              scope: 'user',
              reversible: true
            }
          ]
        },
        apps: {
          items: [
            { id: 'app:git', name: 'git', version: '2.44.0', kind: 'app' },
            { id: 'app:ripgrep', name: 'ripgrep', version: '14.1.0', kind: 'app' }
          ]
        },
        devices: {
          audio: [
            { id: 'out-1', name: 'Speakers', kind: 'output', isDefault: false },
            { id: 'out-2', name: 'Headphones', kind: 'output', isDefault: true }
          ],
          adapters: [{ id: 'eth0', name: 'eth0', ipv4: ['10.0.0.8'], ipv6: [], status: 'up' }],
          dnsServers: ['8.8.8.8'],
          proxy: { enabled: true, http: 'http://proxy:8080', source: 'environment' },
          hosts: {
            path: '/etc/hosts',
            hash: 'bbb',
            contents: '127.0.0.1 localhost\n10.0.0.9 lab.internal\n',
            readable: true
          }
        },
        configs: {
          files: [
            {
              path: '/home/dev/.gitconfig',
              exists: true,
              hash: 'cfg2',
              contents: '[user]\n\tname = Ada Lovelace\n'
            }
          ]
        }
      }
    })

    const diff = diffSnapshots(before, after)
    const byCategory = Object.fromEntries(diff.categories.map((category) => [category.category, category]))

    expect(byCategory.environment.added.some((entry) => entry.label.includes('/opt/new/bin'))).toBe(true)
    expect(byCategory.environment.removed.some((entry) => entry.label.includes('/home/dev/bin'))).toBe(true)
    expect(byCategory.environment.modified.some((entry) => entry.key === 'user:EDITOR')).toBe(true)
    expect(byCategory.environment.added.some((entry) => entry.key === 'user:NEW_FLAG')).toBe(true)

    expect(byCategory.startup.modified.some((entry) => entry.key === 'xdg:user:sync')).toBe(true)
    expect(byCategory.startup.added.some((entry) => entry.key === 'xdg:user:new')).toBe(true)

    expect(byCategory.apps.modified.some((entry) => entry.label.includes('git'))).toBe(true)
    expect(byCategory.apps.added.some((entry) => entry.label.includes('ripgrep'))).toBe(true)
    expect(byCategory.apps.removed.some((entry) => entry.label.includes('GPU'))).toBe(true)

    expect(byCategory.devices.added.some((entry) => entry.label.includes('Headphones'))).toBe(true)
    expect(byCategory.devices.modified.some((entry) => entry.key === 'dns')).toBe(true)
    expect(byCategory.devices.modified.some((entry) => entry.key === 'proxy')).toBe(true)
    expect(byCategory.devices.modified.some((entry) => entry.key.startsWith('hosts:'))).toBe(true)

    const configChange = byCategory.configs.modified.find((entry) => entry.key === '/home/dev/.gitconfig')
    expect(configChange).toBeTruthy()
    expect(configChange?.unifiedDiff).toContain('-	name = Ada')
    expect(configChange?.unifiedDiff).toContain('+	name = Ada Lovelace')

    expect(diff.summary.changedCategories).toEqual(
      expect.arrayContaining(['environment', 'startup', 'apps', 'devices', 'configs'])
    )
  })

  it('compares any two arbitrary snapshots, not only neighbors', () => {
    const tuesday = makeSnapshot({
      id: 'tue',
      createdAt: '2026-03-03T14:00:00.000Z',
      label: 'Tuesday 2 PM'
    })
    const wednesday = makeSnapshot({
      id: 'wed',
      createdAt: '2026-03-04T09:00:00.000Z',
      categories: {
        ...tuesday.categories,
        apps: { items: [{ id: 'app:git', name: 'git', version: '2.43.0', kind: 'app' }] }
      }
    })
    const now = makeSnapshot({
      id: 'now',
      createdAt: '2026-03-05T18:00:00.000Z',
      label: 'Now',
      categories: {
        ...wednesday.categories,
        environment: {
          ...wednesday.categories.environment,
          path: {
            ...wednesday.categories.environment.path,
            user: ['/home/dev/bin', '/usr/bin', '/opt/cuda/bin']
          }
        }
      }
    })

    const skipNeighbor = diffSnapshots(tuesday, now)
    expect(skipNeighbor.fromId).toBe('tue')
    expect(skipNeighbor.toId).toBe('now')
    expect(skipNeighbor.categories.find((category) => category.category === 'environment')?.added.length).toBeGreaterThan(0)
    expect(diffSnapshots(tuesday, wednesday).summary.changedCategories).toContain('apps')
  })

  it('redacts secret environment values by key and token-like content', () => {
    expect(redactValue('API_TOKEN', 'super-secret-value', true)).toEqual({ value: '••••••••', redacted: true })
    expect(redactValue('EDITOR', 'vim', true)).toEqual({ value: 'vim', redacted: false })
    expect(redactValue('GITHUB', 'ghp_abcdefghijklmnopqrstuvwxyz1234', true).redacted).toBe(true)
    expect(redactValue('API_TOKEN', 'plain', false).redacted).toBe(false)
    expect(redactConfigContents('/home/dev/.npmrc', '//registry.npmjs.org/:_authToken=abcd1234', true)).toContain('••••••••')
    expect(
      redactSecretsInText('[url "https://x-access-token:ghs_exampletokenvalue123456@github.com/"]', true)
    ).not.toContain('ghs_exampletokenvalue123456')
  })

  it('redacts secrets in displayed diffs while leaving stored snapshot contents intact', () => {
    const before = makeSnapshot({ id: 'a', createdAt: '2026-01-01T00:00:00.000Z' })
    const after = makeSnapshot({
      id: 'b',
      createdAt: '2026-01-02T00:00:00.000Z',
      categories: {
        configs: {
          files: [
            {
              path: '/home/dev/.gitconfig',
              exists: true,
              hash: 'cfg2',
              contents: '[url "https://x-access-token:ghs_exampletokenvalue123456@github.com/"]\n'
            }
          ]
        }
      }
    })
    const stored = diffSnapshots(before, after)
    const displayed = redactDiffForDisplay(stored, true)
    const storedText = stored.categories.find((category) => category.category === 'configs')?.modified[0]?.after ?? ''
    const displayedText = displayed.categories.find((category) => category.category === 'configs')?.modified[0]?.after ?? ''
    expect(storedText).toContain('ghs_exampletokenvalue123456')
    expect(displayedText).not.toContain('ghs_exampletokenvalue123456')
    expect(displayedText).toContain('••••••••')
  })

  it('builds unified diffs for watched config files', () => {
    const diff = unifiedDiff('alpha\nbeta\n', 'alpha\ngamma\n', '.gitconfig')
    expect(diff).toContain('--- a/.gitconfig')
    expect(diff).toContain('+++ b/.gitconfig')
    expect(diff).toContain('-beta')
    expect(diff).toContain('+gamma')
  })

  it('filters diffs and searches snapshot contents', () => {
    const before = makeSnapshot({ id: 'a', createdAt: '2026-01-01T00:00:00.000Z' })
    const after = makeSnapshot({
      id: 'b',
      createdAt: '2026-01-02T00:00:00.000Z',
      categories: {
        ...before.categories,
        devices: {
          ...before.categories.devices,
          audio: [{ id: 'out-9', name: 'USB DAC', kind: 'output', isDefault: true }]
        }
      }
    })
    const filtered = filterDiff(diffSnapshots(before, after), 'dac', 'devices')
    expect(filtered.categories).toHaveLength(1)
    expect(filtered.categories[0].added[0].label).toContain('USB DAC')

    const hits = searchSnapshots([after], 'USB DAC', 'devices')
    expect(hits[0]?.key).toBe('out-9')
  })
})
