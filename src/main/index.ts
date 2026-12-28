import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { existsSync } from 'node:fs'
import { hostname, platform } from 'node:os'
import { join } from 'node:path'
import { APP_VERSION } from '../shared/constants'
import type { AppSettings, RollbackTarget, SnapshotCategory } from '../shared/types'
import { diffSnapshots, searchSnapshots, buildTimeline } from '../core/diff'
import {
  redactDiffForDisplay,
  redactPreviewForDisplay,
  redactSearchHits,
  redactSnapshotForDisplay
} from '../core/display'
import { renderJsonReport, renderMarkdownReport } from '../core/report'
import { RollbackService } from '../core/rollback'
import { scheduleDue, SnapshotService } from '../core/snapshot'
import { SettingsStore } from '../core/settings'
import { SnapshotStore } from '../core/store'
import { ensureDir, writeTextFile } from '../core/fsutil'

let mainWindow: BrowserWindow | null = null
let store: SnapshotStore
let settingsStore: SettingsStore
let snapshots: SnapshotService
let rollback: RollbackService
let scheduleTimer: NodeJS.Timeout | null = null

function userDataRoot(): string {
  return join(app.getPath('userData'), 'driftwatch-data')
}

function preloadPath(): string {
  const mjs = join(__dirname, '../preload/index.mjs')
  const js = join(__dirname, '../preload/index.js')
  return existsSync(mjs) ? mjs : js
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#0e1116',
    title: 'DriftWatch',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

async function maybeTakeScheduledSnapshot(): Promise<void> {
  const settings = await settingsStore.load()
  if (!scheduleDue(settings.schedule, settings.lastScheduledAt)) return
  await snapshots.takeSnapshot({ trigger: 'scheduled', label: 'Scheduled snapshot' })
  await settingsStore.update({ lastScheduledAt: new Date().toISOString() })
}

function startScheduler(): void {
  if (scheduleTimer) clearInterval(scheduleTimer)
  scheduleTimer = setInterval(() => {
    void maybeTakeScheduledSnapshot()
  }, 60 * 1000)
  void maybeTakeScheduledSnapshot()
}

function registerIpc(): void {
  ipcMain.handle('app:info', async () => ({
    version: APP_VERSION,
    platform: platform(),
    hostname: hostname(),
    userDataPath: userDataRoot(),
    isElevated: typeof process.getuid === 'function' ? process.getuid() === 0 : false
  }))

  ipcMain.handle('snapshots:list', async () => buildTimeline(await store.list()))
  ipcMain.handle('snapshots:get', async (_event, id: string) => {
    const settings = await settingsStore.load()
    return redactSnapshotForDisplay(await store.get(id), settings.redactSecrets)
  })
  ipcMain.handle('snapshots:take', async (_event, input?: { label?: string; notes?: string }) => {
    const snapshot = await snapshots.takeSnapshot({ ...input, trigger: 'manual' })
    const settings = await settingsStore.load()
    return redactSnapshotForDisplay(snapshot, settings.redactSecrets)
  })
  ipcMain.handle('snapshots:compare', async (_event, fromId: string, toId: string) => {
    const [from, to, settings] = await Promise.all([store.get(fromId), store.get(toId), settingsStore.load()])
    return redactDiffForDisplay(diffSnapshots(from, to), settings.redactSecrets)
  })
  ipcMain.handle(
    'snapshots:export',
    async (_event, fromId: string, toId: string, format: 'markdown' | 'json') => {
      const [from, to, settings] = await Promise.all([store.get(fromId), store.get(toId), settingsStore.load()])
      const diff = redactDiffForDisplay(diffSnapshots(from, to), settings.redactSecrets)
      const contents = format === 'json' ? renderJsonReport(diff) : renderMarkdownReport(diff)
      const defaultName = `driftwatch-${fromId.slice(0, 8)}-${toId.slice(0, 8)}.${format === 'json' ? 'json' : 'md'}`
      const result = await dialog.showSaveDialog(mainWindow!, {
        title: 'Export diagnostic report',
        defaultPath: defaultName,
        filters:
          format === 'json'
            ? [{ name: 'JSON', extensions: ['json'] }]
            : [{ name: 'Markdown', extensions: ['md'] }]
      })
      if (result.canceled || !result.filePath) {
        return { path: '', contents, canceled: true }
      }
      await writeTextFile(result.filePath, contents)
      return { path: result.filePath, contents, canceled: false }
    }
  )
  ipcMain.handle('snapshots:search', async (_event, query: string, category?: SnapshotCategory | 'all') => {
    const settings = await settingsStore.load()
    return redactSearchHits(searchSnapshots(await store.list(), query, category ?? 'all'), settings.redactSecrets)
  })
  ipcMain.handle('settings:get', async () => settingsStore.load())
  ipcMain.handle('settings:update', async (_event, patch: Partial<AppSettings>) => {
    const next = await settingsStore.update(patch)
    startScheduler()
    return next
  })
  ipcMain.handle('rollback:preview', async (_event, target: RollbackTarget) => {
    const settings = await settingsStore.load()
    return redactPreviewForDisplay(await rollback.preview(target), settings.redactSecrets)
  })
  ipcMain.handle('rollback:execute', async (_event, target: RollbackTarget) => {
    const settings = await settingsStore.load()
    const result = await rollback.execute(target)
    return { ...result, preview: redactPreviewForDisplay(result.preview, settings.redactSecrets) }
  })
  ipcMain.handle('dialog:watchPath', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Watch a config file or folder',
      properties: ['openFile', 'openDirectory', 'multiSelections'],
      buttonLabel: 'Watch'
    })
    return result.canceled ? null : result.filePaths[0] ?? null
  })
  ipcMain.handle('shell:open', async (_event, target: string) => {
    await shell.openPath(target)
  })
}

app.whenReady().then(async () => {
  await ensureDir(userDataRoot())
  store = new SnapshotStore(userDataRoot())
  settingsStore = new SettingsStore(userDataRoot())
  await store.init()
  await settingsStore.load()
  snapshots = new SnapshotService(store, settingsStore)
  rollback = new RollbackService(store, snapshots)
  registerIpc()
  createWindow()
  startScheduler()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
