import {
  SNAPSHOT_CATEGORIES,
  type CategoryDiff,
  type DiffEntry,
  type Snapshot,
  type SnapshotCategory,
  type SnapshotDiff,
  type TimelineEntry
} from '../shared/types'
import { isProbablyElevatedPath } from './paths'
import { toSummary } from './store'
import { unifiedDiff } from './unifiedDiff'

function stable(value: unknown): string {
  return JSON.stringify(value)
}

function pushChange(
  bucket: CategoryDiff,
  entry: DiffEntry
): void {
  if (entry.kind === 'added') bucket.added.push(entry)
  else if (entry.kind === 'removed') bucket.removed.push(entry)
  else bucket.modified.push(entry)
}

function diffKeyed<T>(
  category: SnapshotCategory,
  beforeItems: T[],
  afterItems: T[],
  keyOf: (item: T) => string,
  labelOf: (item: T) => string,
  serialize: (item: T) => string,
  extra?: (item: T, kind: DiffEntry['kind']) => Partial<DiffEntry>
): CategoryDiff {
  const before = new Map(beforeItems.map((item) => [keyOf(item), item]))
  const after = new Map(afterItems.map((item) => [keyOf(item), item]))
  const keys = new Set([...before.keys(), ...after.keys()])
  const bucket: CategoryDiff = { category, added: [], removed: [], modified: [], unchangedCount: 0 }

  for (const key of [...keys].sort()) {
    const left = before.get(key)
    const right = after.get(key)
    if (left && !right) {
      pushChange(bucket, {
        key,
        label: labelOf(left),
        kind: 'removed',
        before: serialize(left),
        ...extra?.(left, 'removed')
      })
    } else if (!left && right) {
      pushChange(bucket, {
        key,
        label: labelOf(right),
        kind: 'added',
        after: serialize(right),
        ...extra?.(right, 'added')
      })
    } else if (left && right) {
      const beforeText = serialize(left)
      const afterText = serialize(right)
      if (beforeText === afterText) bucket.unchangedCount += 1
      else {
        pushChange(bucket, {
          key,
          label: labelOf(right),
          kind: 'modified',
          before: beforeText,
          after: afterText,
          ...extra?.(right, 'modified')
        })
      }
    }
  }
  return bucket
}

function diffPathList(scope: string, before: string[], after: string[]): DiffEntry[] {
  const entries: DiffEntry[] = []
  const beforeSet = new Set(before)
  const afterSet = new Set(after)
  for (const value of after) {
    if (!beforeSet.has(value)) {
      entries.push({
        key: `path:${scope}:${value}`,
        label: `${scope} PATH + ${value}`,
        kind: 'added',
        after: value,
        reversible: scope === 'user'
      })
    }
  }
  for (const value of before) {
    if (!afterSet.has(value)) {
      entries.push({
        key: `path:${scope}:${value}`,
        label: `${scope} PATH − ${value}`,
        kind: 'removed',
        before: value,
        reversible: scope === 'user'
      })
    }
  }
  if (before.join('\0') !== after.join('\0') && beforeSet.size === afterSet.size && [...beforeSet].every((value) => afterSet.has(value))) {
    entries.push({
      key: `path:${scope}:order`,
      label: `${scope} PATH order`,
      kind: 'modified',
      before: before.join('\n'),
      after: after.join('\n'),
      reversible: scope === 'user'
    })
  }
  return entries
}

function diffEnvironment(before: Snapshot, after: Snapshot): CategoryDiff {
  const bucket: CategoryDiff = { category: 'environment', added: [], removed: [], modified: [], unchangedCount: 0 }
  for (const scope of ['process', 'user', 'system'] as const) {
    const changes = diffPathList(scope, before.categories.environment.path[scope], after.categories.environment.path[scope])
    if (changes.length === 0) bucket.unchangedCount += 1
    for (const change of changes) pushChange(bucket, change)
  }

  const envDiff = diffKeyed(
    'environment',
    before.categories.environment.variables,
    after.categories.environment.variables,
    (item) => `${item.scope}:${item.name}`,
    (item) => `${item.scope} ${item.name}`,
    (item) => item.value,
    (item) => ({ reversible: item.scope === 'user' && !item.redacted })
  )
  bucket.added.push(...envDiff.added)
  bucket.removed.push(...envDiff.removed)
  bucket.modified.push(...envDiff.modified)
  bucket.unchangedCount += envDiff.unchangedCount
  return bucket
}

function diffStartup(before: Snapshot, after: Snapshot): CategoryDiff {
  return diffKeyed(
    'startup',
    before.categories.startup.items,
    after.categories.startup.items,
    (item) => item.id,
    (item) => `${item.name} (${item.source})`,
    (item) => stable({ command: item.command, enabled: item.enabled, location: item.location, scope: item.scope }),
    (item) => ({ reversible: item.reversible })
  )
}

function diffApps(before: Snapshot, after: Snapshot): CategoryDiff {
  return diffKeyed(
    'apps',
    before.categories.apps.items,
    after.categories.apps.items,
    (item) => `${item.kind}:${item.name}`,
    (item) => `${item.kind}: ${item.name}`,
    (item) => stable({ version: item.version, publisher: item.publisher, installDate: item.installDate })
  )
}

function diffDevices(before: Snapshot, after: Snapshot): CategoryDiff {
  const bucket: CategoryDiff = { category: 'devices', added: [], removed: [], modified: [], unchangedCount: 0 }
  const audio = diffKeyed(
    'devices',
    before.categories.devices.audio,
    after.categories.devices.audio,
    (item) => item.id,
    (item) => `${item.kind} audio: ${item.name}`,
    (item) => stable({ name: item.name, kind: item.kind, isDefault: item.isDefault })
  )
  const adapters = diffKeyed(
    'devices',
    before.categories.devices.adapters,
    after.categories.devices.adapters,
    (item) => item.id,
    (item) => `adapter: ${item.name}`,
    (item) => stable({ mac: item.mac, ipv4: item.ipv4, ipv6: item.ipv6, status: item.status })
  )
  bucket.added.push(...audio.added, ...adapters.added)
  bucket.removed.push(...audio.removed, ...adapters.removed)
  bucket.modified.push(...audio.modified, ...adapters.modified)
  bucket.unchangedCount += audio.unchangedCount + adapters.unchangedCount

  const dnsBefore = before.categories.devices.dnsServers.join(', ')
  const dnsAfter = after.categories.devices.dnsServers.join(', ')
  if (dnsBefore === dnsAfter) bucket.unchangedCount += 1
  else {
    bucket.modified.push({
      key: 'dns',
      label: 'DNS servers',
      kind: dnsBefore && !dnsAfter ? 'removed' : !dnsBefore && dnsAfter ? 'added' : 'modified',
      before: dnsBefore,
      after: dnsAfter
    })
  }

  const proxyBefore = stable(before.categories.devices.proxy)
  const proxyAfter = stable(after.categories.devices.proxy)
  if (proxyBefore === proxyAfter) bucket.unchangedCount += 1
  else {
    bucket.modified.push({
      key: 'proxy',
      label: 'Proxy settings',
      kind: 'modified',
      before: proxyBefore,
      after: proxyAfter
    })
  }

  const hostsBefore = before.categories.devices.hosts
  const hostsAfter = after.categories.devices.hosts
  if (hostsBefore.hash === hostsAfter.hash && hostsBefore.contents === hostsAfter.contents) {
    bucket.unchangedCount += 1
  } else {
    bucket.modified.push({
      key: `hosts:${hostsAfter.path || hostsBefore.path}`,
      label: `hosts file (${hostsAfter.path || hostsBefore.path})`,
      kind: 'modified',
      before: hostsBefore.contents,
      after: hostsAfter.contents,
      unifiedDiff: unifiedDiff(hostsBefore.contents, hostsAfter.contents, hostsAfter.path || 'hosts'),
      reversible: true,
      requiresElevation: true
    })
  }
  return bucket
}

function diffConfigs(before: Snapshot, after: Snapshot): CategoryDiff {
  return diffKeyed(
    'configs',
    before.categories.configs.files,
    after.categories.configs.files,
    (item) => item.path,
    (item) => item.path,
    (item) =>
      stable({
        exists: item.exists,
        hash: item.hash,
        contents: item.contents,
        binary: item.binary,
        error: item.error
      }),
    (item, kind) => {
      const previous = before.categories.configs.files.find((file) => file.path === item.path)
      const next = after.categories.configs.files.find((file) => file.path === item.path)
      const left = previous?.contents ?? (previous?.exists ? previous.hash ?? '' : '')
      const right = next?.contents ?? (next?.exists ? next.hash ?? '' : '')
      return {
        before: kind === 'added' ? undefined : left,
        after: kind === 'removed' ? undefined : right,
        unifiedDiff: unifiedDiff(previous?.contents ?? '', next?.contents ?? '', item.path),
        reversible: Boolean(previous?.exists && previous.contents !== undefined && !previous.binary),
        requiresElevation: isProbablyElevatedPath(item.path)
      }
    }
  )
}

export function diffSnapshots(before: Snapshot, after: Snapshot): SnapshotDiff {
  const categories: CategoryDiff[] = [
    diffEnvironment(before, after),
    diffStartup(before, after),
    diffApps(before, after),
    diffDevices(before, after),
    diffConfigs(before, after)
  ]

  const summary = {
    added: categories.reduce((sum, category) => sum + category.added.length, 0),
    removed: categories.reduce((sum, category) => sum + category.removed.length, 0),
    modified: categories.reduce((sum, category) => sum + category.modified.length, 0),
    changedCategories: categories
      .filter((category) => category.added.length + category.removed.length + category.modified.length > 0)
      .map((category) => category.category)
  }

  return {
    fromId: before.id,
    toId: after.id,
    fromCreatedAt: before.createdAt,
    toCreatedAt: after.createdAt,
    fromLabel: before.label,
    toLabel: after.label,
    categories,
    summary
  }
}

export function buildTimeline(snapshots: Snapshot[]): TimelineEntry[] {
  const ordered = [...snapshots].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  return ordered
    .map((snapshot, index) => {
      const summary = toSummary(snapshot)
      if (index === 0) {
        return { ...summary, changedCategories: [...SNAPSHOT_CATEGORIES], changeCount: 0 }
      }
      const diff = diffSnapshots(ordered[index - 1], snapshot)
      return {
        ...summary,
        changedCategories: diff.summary.changedCategories,
        changeCount: diff.summary.added + diff.summary.removed + diff.summary.modified
      }
    })
    .reverse()
}

export function filterDiff(
  diff: SnapshotDiff,
  query: string,
  category: SnapshotCategory | 'all' = 'all'
): SnapshotDiff {
  const needle = query.trim().toLowerCase()
  const categories = diff.categories
    .filter((entry) => category === 'all' || entry.category === category)
    .map((entry) => {
      const match = (item: DiffEntry) => {
        if (!needle) return true
        return [item.key, item.label, item.before, item.after, item.unifiedDiff]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(needle))
      }
      return {
        ...entry,
        added: entry.added.filter(match),
        removed: entry.removed.filter(match),
        modified: entry.modified.filter(match)
      }
    })
  return { ...diff, categories }
}

export function searchSnapshots(
  snapshots: Snapshot[],
  query: string,
  category: SnapshotCategory | 'all' = 'all'
): Array<{ snapshotId: string; createdAt: string; label?: string; category: SnapshotCategory; key: string; excerpt: string }> {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const hits: Array<{
    snapshotId: string
    createdAt: string
    label?: string
    category: SnapshotCategory
    key: string
    excerpt: string
  }> = []

  for (const snapshot of snapshots) {
    const consider = (cat: SnapshotCategory, key: string, excerpt: string) => {
      if (category !== 'all' && category !== cat) return
      if (excerpt.toLowerCase().includes(needle) || key.toLowerCase().includes(needle)) {
        hits.push({
          snapshotId: snapshot.id,
          createdAt: snapshot.createdAt,
          label: snapshot.label,
          category: cat,
          key,
          excerpt: excerpt.slice(0, 240)
        })
      }
    }

    if (snapshot.label) consider('environment', 'label', snapshot.label)
    if (snapshot.notes) consider('environment', 'notes', snapshot.notes)

    for (const entry of snapshot.categories.environment.path.user) consider('environment', 'user PATH', entry)
    for (const entry of snapshot.categories.environment.variables) {
      consider('environment', entry.name, `${entry.name}=${entry.value}`)
    }
    for (const item of snapshot.categories.startup.items) {
      consider('startup', item.id, `${item.name} ${item.command} ${item.source}`)
    }
    for (const item of snapshot.categories.apps.items) {
      consider('apps', item.id, `${item.name} ${item.version} ${item.kind}`)
    }
    for (const device of snapshot.categories.devices.audio) {
      consider('devices', device.id, `${device.kind} ${device.name}`)
    }
    consider('devices', 'dns', snapshot.categories.devices.dnsServers.join(' '))
    consider('devices', 'hosts', snapshot.categories.devices.hosts.contents)
    for (const file of snapshot.categories.configs.files) {
      consider('configs', file.path, `${file.path}\n${file.contents ?? ''}`)
    }
  }

  return hits.slice(0, 200)
}
