import { REDACTED_VALUE } from '../shared/constants'

const SECRET_KEY_RE =
  /(secret|token|password|passwd|pwd|api[_-]?key|private[_-]?key|credential|auth|access[_-]?key|client[_-]?secret|session[_-]?id|connectionstring)/i

const SECRET_VALUE_RE =
  /^(sk-|rk-|ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|xox[baprs]-|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9._-]+)/

export function isSecretKey(name: string): boolean {
  return SECRET_KEY_RE.test(name)
}

export function looksLikeSecretValue(value: string): boolean {
  if (!value || value.length < 12) return false
  if (SECRET_VALUE_RE.test(value)) return true
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(value)) return true
  return false
}

export function redactValue(name: string, value: string, enabled = true): { value: string; redacted: boolean } {
  if (!enabled) return { value, redacted: false }
  if (!value) return { value, redacted: false }
  if (isSecretKey(name) || looksLikeSecretValue(value)) {
    return { value: REDACTED_VALUE, redacted: true }
  }
  return { value, redacted: false }
}

export function redactEnvRecord(
  vars: Record<string, string>,
  enabled = true
): Record<string, { value: string; redacted: boolean }> {
  const out: Record<string, { value: string; redacted: boolean }> = {}
  for (const [name, value] of Object.entries(vars)) {
    out[name] = redactValue(name, value, enabled)
  }
  return out
}

export function redactSecretsInText(contents: string, enabled = true): string {
  if (!enabled || !contents) return contents
  return contents
    .replace(/:\/\/([^/\s:@]+):([^/\s@]+)@/g, `://$1:${REDACTED_VALUE}@`)
    .replace(/:\/\/(ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|x-access-token)[^/\s@]*@/gi, `://${REDACTED_VALUE}@`)
    .replace(/\b(ghp_|gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, REDACTED_VALUE)
    .replace(/\b(sk-|rk-)[A-Za-z0-9_-]{8,}/g, REDACTED_VALUE)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, REDACTED_VALUE)
}

export function redactConfigContents(path: string, contents: string, enabled = true): string {
  if (!enabled) return contents
  const lower = path.toLowerCase()
  const sensitiveFile =
    lower.endsWith('.npmrc') ||
    lower.endsWith('.pypirc') ||
    lower.includes('credentials') ||
    lower.endsWith('.env') ||
    lower.includes('id_rsa') ||
    lower.includes('id_ed25519')

  const lineRedacted = contents
    .split(/\r?\n/)
    .map((line) => {
      const assignment = line.match(/^(\s*(?:export\s+)?)([A-Za-z0-9_.-]+)\s*([=:])\s*(.*)$/)
      if (assignment) {
        const [, prefix, key, sep, raw] = assignment
        if (isSecretKey(key) || looksLikeSecretValue(raw.replace(/^['"]|['"]$/g, ''))) {
          return `${prefix}${key}${sep}${sep === ':' ? ' ' : ''}${REDACTED_VALUE}`
        }
      }
      if (sensitiveFile) {
        const npmToken = line.match(/^(\s*\/\/.+?:_authToken=)(.+)$/i)
        if (npmToken) return `${npmToken[1]}${REDACTED_VALUE}`
        const npmAuth = line.match(/^(\s*\/\/.+?:_password=)(.+)$/i)
        if (npmAuth) return `${npmAuth[1]}${REDACTED_VALUE}`
      }
      return line
    })
    .join('\n')

  return redactSecretsInText(lineRedacted, true)
}
