import type { SnapshotCategory } from './types'

export const APP_NAME = 'DriftWatch'
export const APP_VERSION = '1.0.0'

export const CATEGORY_LABELS: Record<SnapshotCategory, string> = {
  environment: 'Environment & PATH',
  startup: 'Startup & Tasks',
  apps: 'Apps & Updates',
  devices: 'Audio & Network',
  configs: 'Watched Configs'
}

export const CATEGORY_SHORT: Record<SnapshotCategory, string> = {
  environment: 'PATH',
  startup: 'Startup',
  apps: 'Apps',
  devices: 'Devices',
  configs: 'Configs'
}

export const MAX_CONFIG_BYTES = 512 * 1024
export const MAX_FOLDER_FILES = 200
export const REDACTED_VALUE = '••••••••'
