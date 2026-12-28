export function formatWhen(iso: string): string {
  const date = new Date(iso)
  return date.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
}

export function snapshotTitle(label: string | undefined, createdAt: string): string {
  return label?.trim() || formatWhen(createdAt)
}
