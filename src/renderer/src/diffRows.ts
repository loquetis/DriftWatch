export function sideBySideRows(
  before: string,
  after: string
): Array<{ left?: string; right?: string; kind: 'equal' | 'changed' | 'added' | 'removed' }> {
  const a = splitLines(before)
  const b = splitLines(after)
  const rows: Array<{ left?: string; right?: string; kind: 'equal' | 'changed' | 'added' | 'removed' }> = []
  const max = Math.max(a.length, b.length)
  // Prefer a simple aligned view in the renderer; exact unified diffs come from the main process.
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      rows.push({ left: a[i], right: b[j], kind: 'equal' })
      i += 1
      j += 1
      continue
    }
    const nextA = i < a.length ? b.indexOf(a[i], j) : -1
    const nextB = j < b.length ? a.indexOf(b[j], i) : -1
    if (nextA !== -1 && (nextB === -1 || nextA - j <= nextB - i)) {
      while (j < nextA) {
        rows.push({ right: b[j], kind: 'added' })
        j += 1
      }
    } else if (nextB !== -1) {
      while (i < nextB) {
        rows.push({ left: a[i], kind: 'removed' })
        i += 1
      }
    } else if (i < a.length && j < b.length) {
      rows.push({ left: a[i], right: b[j], kind: 'changed' })
      i += 1
      j += 1
    } else if (i < a.length) {
      rows.push({ left: a[i], kind: 'removed' })
      i += 1
    } else {
      rows.push({ right: b[j], kind: 'added' })
      j += 1
    }
    if (rows.length > max + 4000) break
  }
  return rows
}

function splitLines(text: string): string[] {
  if (!text) return []
  const lines = text.split('\n')
  if (text.endsWith('\n')) lines.pop()
  return lines
}
