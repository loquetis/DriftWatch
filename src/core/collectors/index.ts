import type {
  CollectorError,
  SnapshotCategories,
  SnapshotCategory,
  WatchedPath
} from '../../shared/types'
import { collectApps } from './apps'
import { collectConfigs } from './configs'
import { collectDevices } from './devices'
import { collectEnvironment } from './environment'
import { collectStartup } from './startup'

export interface CollectOptions {
  redactSecrets: boolean
  watchedPaths: WatchedPath[]
}

async function runCollector<T>(
  category: SnapshotCategory,
  errors: CollectorError[],
  fallback: T,
  fn: () => Promise<T>
): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    errors.push({
      collector: category,
      message: error instanceof Error ? error.message : String(error)
    })
    return fallback
  }
}

export async function collectAll(options: CollectOptions): Promise<{
  categories: SnapshotCategories
  collectorErrors: CollectorError[]
}> {
  const collectorErrors: CollectorError[] = []
  const categories: SnapshotCategories = {
    environment: await runCollector(
      'environment',
      collectorErrors,
      { path: { process: [], user: [], system: [] }, variables: [] },
      () => collectEnvironment(options.redactSecrets)
    ),
    startup: await runCollector('startup', collectorErrors, { items: [] }, () => collectStartup()),
    apps: await runCollector('apps', collectorErrors, { items: [] }, () => collectApps()),
    devices: await runCollector(
      'devices',
      collectorErrors,
      {
        audio: [],
        adapters: [],
        dnsServers: [],
        proxy: { enabled: false, source: 'unknown' },
        hosts: { path: '', hash: '', contents: '', readable: false }
      },
      () => collectDevices()
    ),
    configs: await runCollector('configs', collectorErrors, { files: [] }, () =>
      collectConfigs(options.watchedPaths)
    )
  }

  return { categories, collectorErrors }
}

export { collectApps, collectConfigs, collectDevices, collectEnvironment, collectStartup }
