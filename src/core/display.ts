import type { RollbackPreview, SearchHit, Snapshot, SnapshotDiff } from '../shared/types'
import { redactConfigContents, redactSecretsInText } from './redact'

export function redactSnapshotForDisplay(snapshot: Snapshot, enabled: boolean): Snapshot {
  if (!enabled) return snapshot
  return {
    ...snapshot,
    categories: {
      ...snapshot.categories,
      devices: {
        ...snapshot.categories.devices,
        hosts: {
          ...snapshot.categories.devices.hosts,
          contents: redactConfigContents(
            snapshot.categories.devices.hosts.path,
            snapshot.categories.devices.hosts.contents,
            true
          )
        }
      },
      configs: {
        files: snapshot.categories.configs.files.map((file) => ({
          ...file,
          contents: file.contents ? redactConfigContents(file.path, file.contents, true) : file.contents
        }))
      }
    }
  }
}

export function redactDiffForDisplay(diff: SnapshotDiff, enabled: boolean): SnapshotDiff {
  if (!enabled) return diff
  return {
    ...diff,
    categories: diff.categories.map((category) => ({
      ...category,
      added: category.added.map((entry) => redactEntry(entry)),
      removed: category.removed.map((entry) => redactEntry(entry)),
      modified: category.modified.map((entry) => redactEntry(entry))
    }))
  }
}

export function redactSearchHits(hits: SearchHit[], enabled: boolean): SearchHit[] {
  if (!enabled) return hits
  return hits.map((hit) => ({
    ...hit,
    excerpt: redactSecretsInText(hit.excerpt, true)
  }))
}

export function redactPreviewForDisplay(preview: RollbackPreview, enabled: boolean): RollbackPreview {
  if (!enabled) return preview
  return {
    ...preview,
    current: redactSecretsInText(preview.current, true),
    restoreTo: redactSecretsInText(preview.restoreTo, true),
    unifiedDiff: preview.unifiedDiff ? redactSecretsInText(preview.unifiedDiff, true) : preview.unifiedDiff,
    warning: preview.warning
      ? preview.warning
      : 'Secret values are redacted in this preview. Restore still writes the original snapshot contents.'
  }
}

function redactEntry<T extends { before?: string; after?: string; unifiedDiff?: string }>(entry: T): T {
  return {
    ...entry,
    before: entry.before ? redactSecretsInText(entry.before, true) : entry.before,
    after: entry.after ? redactSecretsInText(entry.after, true) : entry.after,
    unifiedDiff: entry.unifiedDiff ? redactSecretsInText(entry.unifiedDiff, true) : entry.unifiedDiff
  }
}
