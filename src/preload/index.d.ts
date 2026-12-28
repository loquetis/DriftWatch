import type { DriftWatchApi } from '../shared/types'

declare global {
  interface Window {
    driftwatch: DriftWatchApi
  }
}

export {}
