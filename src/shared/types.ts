export const SNAPSHOT_CATEGORIES = [
  'environment',
  'startup',
  'apps',
  'devices',
  'configs'
] as const

export type SnapshotCategory = (typeof SNAPSHOT_CATEGORIES)[number]

export type SnapshotTrigger = 'manual' | 'scheduled' | 'pre-rollback'

export type ScheduleInterval = 'off' | 'hourly' | 'daily'

export interface PathSnapshot {
  process: string[]
  user: string[]
  system: string[]
}

export interface EnvVariable {
  name: string
  value: string
  scope: 'process' | 'user' | 'system'
  redacted: boolean
}

export interface EnvironmentSnapshot {
  path: PathSnapshot
  variables: EnvVariable[]
}

export interface StartupItem {
  id: string
  name: string
  source: string
  command: string
  enabled: boolean
  location?: string
  scope: 'user' | 'system'
  reversible: boolean
}

export interface StartupSnapshot {
  items: StartupItem[]
}

export interface InstalledApp {
  id: string
  name: string
  version: string
  publisher?: string
  installDate?: string
  kind: 'app' | 'driver' | 'update'
}

export interface AppsSnapshot {
  items: InstalledApp[]
}

export interface AudioDevice {
  id: string
  name: string
  kind: 'input' | 'output'
  isDefault: boolean
}

export interface NetworkAdapter {
  id: string
  name: string
  mac?: string
  ipv4: string[]
  ipv6: string[]
  status: string
}

export interface ProxySettings {
  enabled: boolean
  http?: string
  https?: string
  socks?: string
  pacUrl?: string
  bypass?: string
  source: string
}

export interface HostsSnapshot {
  path: string
  hash: string
  contents: string
  readable: boolean
  error?: string
}

export interface DevicesSnapshot {
  audio: AudioDevice[]
  adapters: NetworkAdapter[]
  dnsServers: string[]
  proxy: ProxySettings
  hosts: HostsSnapshot
}

export interface ConfigFileSnapshot {
  path: string
  exists: boolean
  hash?: string
  contents?: string
  mtime?: string
  size?: number
  truncated?: boolean
  binary?: boolean
  error?: string
}

export interface ConfigsSnapshot {
  files: ConfigFileSnapshot[]
}

export interface CollectorError {
  collector: SnapshotCategory
  message: string
}

export interface SnapshotCategories {
  environment: EnvironmentSnapshot
  startup: StartupSnapshot
  apps: AppsSnapshot
  devices: DevicesSnapshot
  configs: ConfigsSnapshot
}

export interface Snapshot {
  id: string
  createdAt: string
  label?: string
  notes?: string
  trigger: SnapshotTrigger
  platform: string
  hostname: string
  categories: SnapshotCategories
  collectorErrors: CollectorError[]
}

export interface SnapshotSummary {
  id: string
  createdAt: string
  label?: string
  notes?: string
  trigger: SnapshotTrigger
  platform: string
  hostname: string
  collectorErrors: CollectorError[]
  categoryCounts: Record<SnapshotCategory, number>
}

export type DiffChangeKind = 'added' | 'removed' | 'modified'

export interface DiffEntry {
  key: string
  label: string
  kind: DiffChangeKind
  before?: string
  after?: string
  unifiedDiff?: string
  reversible?: boolean
  requiresElevation?: boolean
}

export interface CategoryDiff {
  category: SnapshotCategory
  added: DiffEntry[]
  removed: DiffEntry[]
  modified: DiffEntry[]
  unchangedCount: number
}

export interface SnapshotDiff {
  fromId: string
  toId: string
  fromCreatedAt: string
  toCreatedAt: string
  fromLabel?: string
  toLabel?: string
  categories: CategoryDiff[]
  summary: {
    added: number
    removed: number
    modified: number
    changedCategories: SnapshotCategory[]
  }
}

export interface TimelineEntry extends SnapshotSummary {
  changedCategories: SnapshotCategory[]
  changeCount: number
}

export type RollbackTargetType = 'config' | 'env' | 'path-user' | 'startup'

export interface RollbackTarget {
  type: RollbackTargetType
  snapshotId: string
  key: string
}

export interface RollbackPreview {
  target: RollbackTarget
  title: string
  action: string
  current: string
  restoreTo: string
  unifiedDiff?: string
  requiresElevation: boolean
  elevationGuidance?: string
  reversible: boolean
  warning?: string
}

export interface RollbackResult {
  ok: boolean
  preview: RollbackPreview
  safetySnapshotId?: string
  error?: string
  requiresElevation?: boolean
  elevationGuidance?: string
}

export interface WatchedPath {
  path: string
  enabled: boolean
}

export interface AppSettings {
  schedule: ScheduleInterval
  redactSecrets: boolean
  watchedPaths: WatchedPath[]
  lastScheduledAt?: string
}

export interface AppInfo {
  version: string
  platform: string
  hostname: string
  userDataPath: string
  isElevated: boolean
}

export interface SearchHit {
  snapshotId: string
  createdAt: string
  label?: string
  category: SnapshotCategory
  key: string
  excerpt: string
}

export interface DriftWatchApi {
  getAppInfo: () => Promise<AppInfo>
  listSnapshots: () => Promise<TimelineEntry[]>
  getSnapshot: (id: string) => Promise<Snapshot>
  takeSnapshot: (input?: { label?: string; notes?: string }) => Promise<Snapshot>
  compareSnapshots: (fromId: string, toId: string) => Promise<SnapshotDiff>
  exportReport: (
    fromId: string,
    toId: string,
    format: 'markdown' | 'json'
  ) => Promise<{ path: string; contents: string; canceled: boolean }>
  search: (query: string, category?: SnapshotCategory | 'all') => Promise<SearchHit[]>
  getSettings: () => Promise<AppSettings>
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>
  previewRollback: (target: RollbackTarget) => Promise<RollbackPreview>
  executeRollback: (target: RollbackTarget) => Promise<RollbackResult>
  pickWatchPath: () => Promise<string | null>
}
