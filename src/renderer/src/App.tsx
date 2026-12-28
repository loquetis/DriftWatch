import { useEffect, useMemo, useState } from 'react'
import { CATEGORY_LABELS, CATEGORY_SHORT } from '../../shared/constants'
import {
  SNAPSHOT_CATEGORIES,
  type AppInfo,
  type AppSettings,
  type DiffEntry,
  type RollbackPreview,
  type RollbackTarget,
  type SearchHit,
  type SnapshotCategory,
  type SnapshotDiff,
  type TimelineEntry
} from '../../shared/types'
import { sideBySideRows } from './diffRows'
import { formatWhen, snapshotTitle } from './format'

type View = 'timeline' | 'settings'

export default function App() {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [timeline, setTimeline] = useState<TimelineEntry[]>([])
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [view, setView] = useState<View>('timeline')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [fromId, setFromId] = useState<string>('')
  const [toId, setToId] = useState<string>('')
  const [diff, setDiff] = useState<SnapshotDiff | null>(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<SnapshotCategory | 'all'>('all')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [label, setLabel] = useState('')
  const [notes, setNotes] = useState('')
  const [preview, setPreview] = useState<RollbackPreview | null>(null)

  const api = window.driftwatch

  async function refresh(): Promise<TimelineEntry[]> {
    const [nextInfo, nextTimeline, nextSettings] = await Promise.all([
      api.getAppInfo(),
      api.listSnapshots(),
      api.getSettings()
    ])
    setInfo(nextInfo)
    setTimeline(nextTimeline)
    setSettings(nextSettings)
    return nextTimeline
  }

  useEffect(() => {
    if (!api) {
      setError('DriftWatch must be launched as the desktop app.')
      return
    }
    void refresh()
      .then((entries) => {
        if (entries[0]) setSelectedId(entries[0].id)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [])

  useEffect(() => {
    if (!selectedId || timeline.length === 0) return
    const selectedIndex = timeline.findIndex((entry) => entry.id === selectedId)
    const previous = timeline[selectedIndex + 1]
    const nextFrom = fromId || previous?.id || selectedId
    const nextTo = toId || selectedId
    if (!fromId) setFromId(nextFrom)
    if (!toId) setToId(nextTo)
  }, [selectedId, timeline])

  useEffect(() => {
    if (!fromId || !toId || !api) return
    void api
      .compareSnapshots(fromId, toId)
      .then(setDiff)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [fromId, toId, timeline.length])

  useEffect(() => {
    if (!api) return
    if (!query.trim()) {
      setHits([])
      return
    }
    const handle = setTimeout(() => {
      void api.search(query, category).then(setHits)
    }, 180)
    return () => clearTimeout(handle)
  }, [query, category])

  const filteredDiff = useMemo(() => {
    if (!diff) return null
    const needle = query.trim().toLowerCase()
    return {
      ...diff,
      categories: diff.categories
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
    }
  }, [diff, query, category])

  async function takeSnapshot(): Promise<void> {
    setBusy(true)
    setError('')
    try {
      const snapshot = await api.takeSnapshot({ label, notes })
      setLabel('')
      setNotes('')
      const entries = await refresh()
      setSelectedId(snapshot.id)
      setToId(snapshot.id)
      const previous = entries.find((entry) => entry.id !== snapshot.id)
      setFromId(previous?.id ?? snapshot.id)
      setStatus(`Snapshot saved${snapshot.label ? `: ${snapshot.label}` : ''}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function exportReport(format: 'markdown' | 'json'): Promise<void> {
    if (!fromId || !toId) return
    const result = await api.exportReport(fromId, toId, format)
    if (result.canceled) {
      setStatus('Export canceled')
      return
    }
    setStatus(`Report saved: ${result.path}`)
  }

  function rollbackTargetFor(entry: DiffEntry, categoryName: SnapshotCategory): RollbackTarget | null {
    if (!fromId) return null
    if (categoryName === 'configs' && entry.reversible) {
      return { type: 'config', snapshotId: fromId, key: entry.key }
    }
    if (categoryName === 'devices' && entry.key.startsWith('hosts:')) {
      return { type: 'config', snapshotId: fromId, key: entry.key.slice('hosts:'.length) }
    }
    if (categoryName === 'environment' && entry.reversible) {
      if (entry.key.startsWith('path:user')) return { type: 'path-user', snapshotId: fromId, key: 'PATH' }
      if (entry.key.startsWith('user:')) return { type: 'env', snapshotId: fromId, key: entry.key }
    }
    if (categoryName === 'startup' && entry.reversible) {
      return { type: 'startup', snapshotId: fromId, key: entry.key }
    }
    return null
  }

  async function openRollback(target: RollbackTarget): Promise<void> {
    setPreview(await api.previewRollback(target))
  }

  async function confirmRollback(): Promise<void> {
    if (!preview) return
    setBusy(true)
    try {
      const result = await api.executeRollback(preview.target)
      if (!result.ok) {
        setError(result.error || 'Rollback failed')
        if (result.elevationGuidance) setStatus(result.elevationGuidance)
      } else {
        setStatus(`Restored ${preview.title}. Safety snapshot ${result.safetySnapshotId?.slice(0, 8)} saved.`)
        setPreview(null)
        await refresh()
      }
    } finally {
      setBusy(false)
    }
  }

  if (!api) {
    return <div className="empty">Launch DriftWatch as a desktop application.</div>
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="logo" />
          <div>
            <h1>DriftWatch</h1>
            <span>
              Silent app & config snapshotter
              {info ? ` · ${info.platform} · ${info.hostname}` : ''}
            </span>
          </div>
        </div>
        <div className="top-actions">
          <input
            placeholder="Label, e.g. Before GPU driver update"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            style={{ width: 260, background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 8, padding: '7px 9px' }}
          />
          <input
            placeholder="Notes"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            style={{ width: 180, background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 8, padding: '7px 9px' }}
          />
          <button className="btn primary" disabled={busy} onClick={() => void takeSnapshot()}>
            {busy ? 'Working…' : 'Take Snapshot Now'}
          </button>
          <button className="btn" onClick={() => setView(view === 'settings' ? 'timeline' : 'settings')}>
            {view === 'settings' ? 'Timeline' : 'Settings'}
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside className="sidebar">
          <div className="sidebar-head">
            <h2>Timeline</h2>
            <span className="status-line">{timeline.length} snapshots</span>
          </div>
          <div className="timeline">
            {timeline.length === 0 && <div className="empty">No snapshots yet. Take one to start the baseline.</div>}
            {timeline.map((entry) => (
              <button
                key={entry.id}
                className={`tick ${selectedId === entry.id ? 'active' : ''}`}
                onClick={() => {
                  setSelectedId(entry.id)
                  setToId(entry.id)
                  const index = timeline.findIndex((item) => item.id === entry.id)
                  setFromId(timeline[index + 1]?.id ?? entry.id)
                  setView('timeline')
                }}
              >
                <div className="when">{snapshotTitle(entry.label, entry.createdAt)}</div>
                <div className="meta">
                  {formatWhen(entry.createdAt)} · {entry.trigger}
                  {entry.changeCount
                    ? ` · ${entry.changeCount} changes`
                    : timeline[timeline.length - 1]?.id === entry.id
                      ? ' · baseline'
                      : ' · no drift'}
                </div>
                <div className="badges">
                  {entry.changedCategories.map((cat) => (
                    <span key={cat} className={`badge ${cat}`}>
                      {CATEGORY_SHORT[cat]}
                    </span>
                  ))}
                </div>
              </button>
            ))}
          </div>
        </aside>

        <main className="main">
          {view === 'settings' && settings ? (
            <SettingsPanel
              settings={settings}
              onSave={async (patch) => {
                const next = await api.updateSettings(patch)
                setSettings(next)
                setStatus('Settings saved')
              }}
              onPick={async () => api.pickWatchPath()}
            />
          ) : (
            <>
              <div className="toolbar">
                <div className="compare-bar">
                  <span className="status-line">Compare</span>
                  <select value={fromId} onChange={(event) => setFromId(event.target.value)}>
                    {timeline.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {snapshotTitle(entry.label, entry.createdAt)}
                      </option>
                    ))}
                  </select>
                  <span className="status-line">vs</span>
                  <select value={toId} onChange={(event) => setToId(event.target.value)}>
                    {timeline.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {snapshotTitle(entry.label, entry.createdAt)}
                      </option>
                    ))}
                  </select>
                  <button className="btn" disabled={!fromId || !toId} onClick={() => void exportReport('markdown')}>
                    Export Markdown
                  </button>
                  <button className="btn" disabled={!fromId || !toId} onClick={() => void exportReport('json')}>
                    Export JSON
                  </button>
                </div>
                <div className="filters">
                  <input
                    placeholder='Search snapshots and changes — PATH, audio, startup, a keyword…'
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  <select value={category} onChange={(event) => setCategory(event.target.value as SnapshotCategory | 'all')}>
                    <option value="all">All categories</option>
                    {SNAPSHOT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>
                {(status || error) && <div className={error ? 'error' : 'status-line'}>{error || status}</div>}
              </div>
              <div className="content">
                {hits.length > 0 && (
                  <div className="hits">
                    {hits.slice(0, 8).map((hit) => (
                      <button
                        key={`${hit.snapshotId}-${hit.key}-${hit.excerpt}`}
                        className="hit"
                        onClick={() => {
                          setSelectedId(hit.snapshotId)
                          setToId(hit.snapshotId)
                        }}
                      >
                        <strong>{CATEGORY_SHORT[hit.category]}</strong> · {hit.label || formatWhen(hit.createdAt)} · {hit.key}
                        <div className="status-line">{hit.excerpt}</div>
                      </button>
                    ))}
                  </div>
                )}
                {!filteredDiff && <div className="empty">Take two snapshots to compare what drifted.</div>}
                {filteredDiff && (
                  <>
                    <div className="summary-strip">
                      <div className="stat">
                        <b>{filteredDiff.summary.added}</b>
                        <span>Added</span>
                      </div>
                      <div className="stat">
                        <b>{filteredDiff.summary.removed}</b>
                        <span>Removed</span>
                      </div>
                      <div className="stat">
                        <b>{filteredDiff.summary.modified}</b>
                        <span>Modified</span>
                      </div>
                    </div>
                    {filteredDiff.categories.map((block) => {
                      const entries = [...block.added, ...block.removed, ...block.modified]
                      return (
                        <section key={block.category} className="category-block">
                          <h3>
                            <span>{CATEGORY_LABELS[block.category]}</span>
                            <span className="status-line">
                              {entries.length} changes · {block.unchangedCount} unchanged
                            </span>
                          </h3>
                          {entries.length === 0 && <div className="change status-line">No matching drift in this category.</div>}
                          {entries.map((entry) => {
                            const target = rollbackTargetFor(entry, block.category)
                            return (
                              <article key={`${block.category}-${entry.kind}-${entry.key}`} className="change">
                                <div className="change-head">
                                  <div>
                                    <div className="change-title">{entry.label}</div>
                                    <div className="change-key mono">{entry.key}</div>
                                  </div>
                                  <div className="row">
                                    <span className={`badge ${entry.kind}`}>{entry.kind}</span>
                                    {target && (
                                      <button className="btn" onClick={() => void openRollback(target)}>
                                        Preview rollback
                                      </button>
                                    )}
                                  </div>
                                </div>
                                {entry.unifiedDiff ? (
                                  <SideBySide before={entry.before ?? ''} after={entry.after ?? ''} />
                                ) : (
                                  <div className="split">
                                    <div className="pane">
                                      <header>Before</header>
                                      <pre>{entry.before ?? '—'}</pre>
                                    </div>
                                    <div className="pane">
                                      <header>After</header>
                                      <pre>{entry.after ?? '—'}</pre>
                                    </div>
                                  </div>
                                )}
                              </article>
                            )
                          })}
                        </section>
                      )
                    })}
                  </>
                )}
              </div>
            </>
          )}
        </main>
      </div>

      {preview && (
        <div className="modal-backdrop" onClick={() => setPreview(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h2>Rollback preview</h2>
            <p>{preview.action}</p>
            {preview.warning && <div className="warning">{preview.warning}</div>}
            {preview.requiresElevation && preview.elevationGuidance && (
              <div className="warning">{preview.elevationGuidance}</div>
            )}
            <SideBySide before={preview.current} after={preview.restoreTo} />
            <div className="row" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
              <button className="btn ghost" onClick={() => setPreview(null)}>
                Cancel
              </button>
              <button className="btn primary" disabled={!preview.reversible || busy} onClick={() => void confirmRollback()}>
                Take safety snapshot & restore
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function SideBySide({ before, after }: { before: string; after: string }) {
  const rows = sideBySideRows(before, after)
  return (
    <div className="pane" style={{ marginTop: 8, maxHeight: 320 }}>
      <header>Side-by-side diff</header>
      <table className="diff-table">
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className={row.kind}>
              <td>{row.left ?? ''}</td>
              <td>{row.right ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function SettingsPanel({
  settings,
  onSave,
  onPick
}: {
  settings: AppSettings
  onSave: (patch: Partial<AppSettings>) => Promise<void>
  onPick: () => Promise<string | null>
}) {
  const [draft, setDraft] = useState(settings)
  const [draftPath, setDraftPath] = useState('')
  const [saved, setSaved] = useState('')
  useEffect(() => setDraft(settings), [settings])

  return (
    <div className="content">
      {saved && <div className="status-line" style={{ marginBottom: 12 }}>{saved}</div>}
      <div className="settings-grid">
        <div className="field">
          <label>Background schedule</label>
          <select
            value={draft.schedule}
            onChange={(event) => setDraft({ ...draft, schedule: event.target.value as AppSettings['schedule'] })}
          >
            <option value="off">On demand only</option>
            <option value="hourly">Hourly</option>
            <option value="daily">Daily</option>
          </select>
        </div>
        <label className="row">
          <input
            type="checkbox"
            checked={draft.redactSecrets}
            onChange={(event) => setDraft({ ...draft, redactSecrets: event.target.checked })}
          />
          Redact obvious secret, token, and password values in environment snapshots and displayed diffs
        </label>
        <div className="field">
          <label>Watched config files and folders</label>
          <div className="watch-list">
            {draft.watchedPaths.map((entry) => (
              <div className="watch-item" key={entry.path}>
                <label className="row">
                  <input
                    type="checkbox"
                    checked={entry.enabled}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        watchedPaths: draft.watchedPaths.map((item) =>
                          item.path === entry.path ? { ...item, enabled: event.target.checked } : item
                        )
                      })
                    }
                  />
                  <span className="mono">{entry.path}</span>
                </label>
                <button
                  className="btn danger"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      watchedPaths: draft.watchedPaths.filter((item) => item.path !== entry.path)
                    })
                  }
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
          <div className="row">
            <input
              className="mono"
              placeholder="Type a file or folder path"
              value={draftPath}
              onChange={(event) => setDraftPath(event.target.value)}
              style={{ flex: 1, background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 8, padding: '7px 9px' }}
            />
            <button
              className="btn"
              onClick={() => {
                const path = draftPath.trim()
                if (!path) return
                setDraft({ ...draft, watchedPaths: [...draft.watchedPaths, { path, enabled: true }] })
                setDraftPath('')
              }}
            >
              Add path
            </button>
            <button
              className="btn"
              onClick={() => {
                void onPick().then((path) => {
                  if (!path) return
                  setDraft({ ...draft, watchedPaths: [...draft.watchedPaths, { path, enabled: true }] })
                })
              }}
            >
              Browse…
            </button>
            <button
              className="btn primary"
              onClick={() => {
                void onSave(draft).then(() => setSaved('Settings saved'))
              }}
            >
              Save settings
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
