import type { Snapshot, SnapshotCategories } from '../src/shared/types'

export function defaultCategories(): SnapshotCategories {
  return {
    environment: {
      path: {
        process: ['/usr/bin', '/bin'],
        user: ['/home/dev/bin', '/usr/bin'],
        system: ['/usr/bin', '/bin']
      },
      variables: [
        { name: 'EDITOR', value: 'vim', scope: 'user', redacted: false },
        { name: 'API_TOKEN', value: '••••••••', scope: 'user', redacted: true }
      ]
    },
    startup: {
      items: [
        {
          id: 'xdg:user:sync',
          name: 'sync-agent',
          source: 'xdg-autostart',
          command: '/usr/bin/sync-agent',
          enabled: true,
          scope: 'user',
          reversible: true
        }
      ]
    },
    apps: {
      items: [
        { id: 'app:git', name: 'git', version: '2.43.0', kind: 'app' },
        { id: 'driver:gpu', name: 'GPU', version: '1.0', kind: 'driver' }
      ]
    },
    devices: {
      audio: [{ id: 'out-1', name: 'Speakers', kind: 'output', isDefault: true }],
      adapters: [{ id: 'eth0', name: 'eth0', ipv4: ['10.0.0.8'], ipv6: [], status: 'up' }],
      dnsServers: ['1.1.1.1'],
      proxy: { enabled: false, source: 'environment' },
      hosts: { path: '/etc/hosts', hash: 'aaa', contents: '127.0.0.1 localhost\n', readable: true }
    },
    configs: {
      files: [
        {
          path: '/home/dev/.gitconfig',
          exists: true,
          hash: 'cfg1',
          contents: '[user]\n\tname = Ada\n'
        }
      ]
    }
  }
}

export function makeSnapshot(
  overrides: Omit<Partial<Snapshot>, 'categories'> & {
    id: string
    createdAt: string
    categories?: Partial<SnapshotCategories>
  }
): Snapshot {
  const base = defaultCategories()
  return {
    trigger: 'manual',
    platform: 'linux',
    hostname: 'testhost',
    collectorErrors: [],
    ...overrides,
    categories: {
      environment: overrides.categories?.environment ?? base.environment,
      startup: overrides.categories?.startup ?? base.startup,
      apps: overrides.categories?.apps ?? base.apps,
      devices: overrides.categories?.devices ?? base.devices,
      configs: overrides.categories?.configs ?? base.configs
    }
  }
}
