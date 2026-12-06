
export interface PetAnnouncement {
  source: string
  kind: 'balance' | 'cost' | 'plan'
  title: string
  amount?: string
  percent?: number
  resetAt?: string
  note?: string
  tone: 'ok' | 'warn' | 'low'
  ttlMs: number
  at: number
}

export const ANNOUNCE_DEFAULT_TTL_MS = 10_000

export const MAX_ANNOUNCEMENTS = 4

export const ANNOUNCE_MAX_TTL_MS = 7_200_000

const TITLE_MAX = 80
const TEXT_MAX = 120
const SOURCE_MAX = 64

function boundedString(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  return trimmed.length <= max ? trimmed : trimmed.slice(0, max)
}

export function parseAnnouncement(input: unknown, now: number): PetAnnouncement | undefined {
  if (typeof input !== 'object' || input === null) return undefined
  const data = input as Record<string, unknown>
  const source = boundedString(data.source, SOURCE_MAX)
  const title = boundedString(data.title, TITLE_MAX)
  if (source === undefined || title === undefined) return undefined
  const kind = data.kind === 'balance' || data.kind === 'cost' || data.kind === 'plan' ? data.kind : undefined
  if (kind === undefined) return undefined
  const amount = boundedString(data.amount, TEXT_MAX)
  const resetAt = boundedString(data.resetAt, TEXT_MAX)
  const note = boundedString(data.note, TITLE_MAX)
  const percent = typeof data.percent === 'number' && Number.isFinite(data.percent)
    ? Math.max(0, Math.min(100, data.percent))
    : undefined
  if ((kind === 'balance' || kind === 'cost') && amount === undefined) return undefined
  if (kind === 'plan' && percent === undefined) return undefined
  const tone = data.tone === 'warn' || data.tone === 'low' ? data.tone : 'ok'
  const ttlMs = typeof data.ttlMs === 'number' && Number.isFinite(data.ttlMs)
    ? Math.max(1000, Math.min(ANNOUNCE_MAX_TTL_MS, data.ttlMs))
    : ANNOUNCE_DEFAULT_TTL_MS
  return {
    source,
    kind,
    title,
    ...(amount !== undefined ? { amount } : {}),
    ...(percent !== undefined ? { percent } : {}),
    ...(resetAt !== undefined ? { resetAt } : {}),
    ...(note !== undefined ? { note } : {}),
    tone,
    ttlMs,
    at: now,
  }
}

export function announcementFresh(announcement: PetAnnouncement, now: number): boolean {
  return now - announcement.at < announcement.ttlMs
}
