import { CATEGORY_LABELS } from '../shared/constants'
import type { SnapshotDiff } from '../shared/types'

export function renderMarkdownReport(diff: SnapshotDiff): string {
  const lines: string[] = [
    '# DriftWatch diagnostic report',
    '',
    `- From: ${diff.fromLabel || diff.fromId} (${diff.fromCreatedAt})`,
    `- To: ${diff.toLabel || diff.toId} (${diff.toCreatedAt})`,
    `- Added: ${diff.summary.added}`,
    `- Removed: ${diff.summary.removed}`,
    `- Modified: ${diff.summary.modified}`,
    `- Changed categories: ${diff.summary.changedCategories.join(', ') || 'none'}`,
    ''
  ]

  for (const category of diff.categories) {
    const count = category.added.length + category.removed.length + category.modified.length
    lines.push(`## ${CATEGORY_LABELS[category.category]}`)
    lines.push('')
    if (count === 0) {
      lines.push('No changes.')
      lines.push('')
      continue
    }
    for (const [title, entries] of [
      ['Added', category.added],
      ['Removed', category.removed],
      ['Modified', category.modified]
    ] as const) {
      if (entries.length === 0) continue
      lines.push(`### ${title}`)
      lines.push('')
      for (const entry of entries) {
        lines.push(`- **${entry.label}**`)
        if (entry.before) lines.push(`  - Before: \`${truncate(entry.before)}\``)
        if (entry.after) lines.push(`  - After: \`${truncate(entry.after)}\``)
        if (entry.unifiedDiff) {
          lines.push('')
          lines.push('```diff')
          lines.push(entry.unifiedDiff)
          lines.push('```')
        }
      }
      lines.push('')
    }
  }

  return lines.join('\n')
}

export function renderJsonReport(diff: SnapshotDiff): string {
  return `${JSON.stringify(diff, null, 2)}\n`
}

function truncate(value: string, max = 180): string {
  const compact = value.replace(/\s+/g, ' ').trim()
  return compact.length > max ? `${compact.slice(0, max)}…` : compact
}
