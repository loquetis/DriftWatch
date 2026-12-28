import { createHash } from 'node:crypto'

export function sha256(contents: string | Buffer): string {
  return createHash('sha256').update(contents).digest('hex')
}

export function shortHash(contents: string | Buffer): string {
  return sha256(contents).slice(0, 12)
}
