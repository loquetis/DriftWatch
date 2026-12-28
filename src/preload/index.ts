import { contextBridge, ipcRenderer } from 'electron'
import type { AppSettings, DriftWatchApi, RollbackTarget, SnapshotCategory } from '../shared/types'

const api: DriftWatchApi = {
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  listSnapshots: () => ipcRenderer.invoke('snapshots:list'),
  getSnapshot: (id: string) => ipcRenderer.invoke('snapshots:get', id),
  takeSnapshot: (input) => ipcRenderer.invoke('snapshots:take', input),
  compareSnapshots: (fromId: string, toId: string) => ipcRenderer.invoke('snapshots:compare', fromId, toId),
  exportReport: (fromId, toId, format) => ipcRenderer.invoke('snapshots:export', fromId, toId, format),
  search: (query: string, category?: SnapshotCategory | 'all') => ipcRenderer.invoke('snapshots:search', query, category),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch: Partial<AppSettings>) => ipcRenderer.invoke('settings:update', patch),
  previewRollback: (target: RollbackTarget) => ipcRenderer.invoke('rollback:preview', target),
  executeRollback: (target: RollbackTarget) => ipcRenderer.invoke('rollback:execute', target),
  pickWatchPath: () => ipcRenderer.invoke('dialog:watchPath')
}

contextBridge.exposeInMainWorld('driftwatch', api)
