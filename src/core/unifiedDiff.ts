export interface DiffLine {
  type: 'equal' | 'insert' | 'delete'
  text: string
}

function splitLines(text: string): string[] {
  if (text === '') return []
  const lines = text.split('\n')
  if (text.endsWith('\n')) lines.pop()
  return lines
}

function lcsMatrix(a: string[], b: string[]): number[][] {
  const rows = a.length
  const cols = b.length
  const dp: number[][] = Array.from({ length: rows + 1 }, () => Array<number>(cols + 1).fill(0))
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  return dp
}

export function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before)
  const b = splitLines(after)

  if (a.length > 2500 || b.length > 2500) {
    return naiveDiff(a, b)
  }

  const dp = lcsMatrix(a, b)
  const result: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      result.push({ type: 'equal', text: a[i] })
      i += 1
      j += 1
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: 'delete', text: a[i] })
      i += 1
    } else {
      result.push({ type: 'insert', text: b[j] })
      j += 1
    }
  }
  while (i < a.length) {
    result.push({ type: 'delete', text: a[i] })
    i += 1
  }
  while (j < b.length) {
    result.push({ type: 'insert', text: b[j] })
    j += 1
  }
  return result
}

function naiveDiff(a: string[], b: string[]): DiffLine[] {
  const result: DiffLine[] = []
  const max = Math.max(a.length, b.length)
  for (let i = 0; i < max; i += 1) {
    if (i < a.length && i < b.length && a[i] === b[i]) {
      result.push({ type: 'equal', text: a[i] })
    } else {
      if (i < a.length) result.push({ type: 'delete', text: a[i] })
      if (i < b.length) result.push({ type: 'insert', text: b[i] })
    }
  }
  return result
}

export function unifiedDiff(before: string, after: string, filePath = 'file'): string {
  if (before === after) return ''
  const lines = diffLines(before, after)
  const hunks: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`]
  let oldLine = 1
  let newLine = 1
  let i = 0

  while (i < lines.length) {
    if (lines[i].type === 'equal') {
      oldLine += 1
      newLine += 1
      i += 1
      continue
    }

    const contextStart = Math.max(0, i - 3)
    let prefixEquals = 0
    for (let k = contextStart; k < i; k += 1) {
      if (lines[k].type === 'equal') prefixEquals += 1
    }

    const hunkOldStart = Math.max(1, oldLine - prefixEquals)
    const hunkNewStart = Math.max(1, newLine - prefixEquals)
    const body: string[] = []
    let oldCount = 0
    let newCount = 0

    for (let k = contextStart; k < i; k += 1) {
      if (lines[k].type === 'equal') {
        body.push(` ${lines[k].text}`)
        oldCount += 1
        newCount += 1
      }
    }

    let trailing = 0
    while (i < lines.length && (lines[i].type !== 'equal' || trailing < 3)) {
      const line = lines[i]
      if (line.type === 'equal') {
        body.push(` ${line.text}`)
        oldCount += 1
        newCount += 1
        oldLine += 1
        newLine += 1
        trailing += 1
      } else if (line.type === 'delete') {
        body.push(`-${line.text}`)
        oldCount += 1
        oldLine += 1
        trailing = 0
      } else {
        body.push(`+${line.text}`)
        newCount += 1
        newLine += 1
        trailing = 0
      }
      i += 1
      if (line.type === 'equal' && trailing >= 3) {
        const nextChange = lines.slice(i).findIndex((entry) => entry.type !== 'equal')
        if (nextChange === -1 || nextChange > 3) break
      }
    }

    hunks.push(`@@ -${hunkOldStart},${oldCount} +${hunkNewStart},${newCount} @@`)
    hunks.push(...body)
  }

  return hunks.join('\n')
}

export function sideBySideRows(
  before: string,
  after: string
): Array<{ left?: string; right?: string; kind: 'equal' | 'changed' | 'added' | 'removed' }> {
  const lines = diffLines(before, after)
  const rows: Array<{ left?: string; right?: string; kind: 'equal' | 'changed' | 'added' | 'removed' }> = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.type === 'equal') {
      rows.push({ left: line.text, right: line.text, kind: 'equal' })
      i += 1
      continue
    }
    const deletes: string[] = []
    const inserts: string[] = []
    while (i < lines.length && lines[i].type === 'delete') {
      deletes.push(lines[i].text)
      i += 1
    }
    while (i < lines.length && lines[i].type === 'insert') {
      inserts.push(lines[i].text)
      i += 1
    }
    const max = Math.max(deletes.length, inserts.length)
    for (let n = 0; n < max; n += 1) {
      const left = deletes[n]
      const right = inserts[n]
      if (left !== undefined && right !== undefined) rows.push({ left, right, kind: 'changed' })
      else if (left !== undefined) rows.push({ left, kind: 'removed' })
      else rows.push({ right, kind: 'added' })
    }
  }
  return rows
}
