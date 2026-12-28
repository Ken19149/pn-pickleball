/**
 * Bangkok local time helpers (UTC+7, no daylight saving).
 * Dates are 'YYYY-MM-DD' strings; times of day are minutes after midnight.
 */
export type Ymd = string
const OFFSET_MS = 7 * 3_600_000
const DAY_MS = 86_400_000

const pad = (n: number) => String(n).padStart(2, '0')
const ymdOfUtcMidnight = (ms: number): Ymd => {
  const d = new Date(ms)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}
const utcMidnightOf = (ymd: Ymd) => Date.parse(`${ymd}T00:00:00Z`)

export const isYmd = (s: unknown): s is Ymd => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(utcMidnightOf(s))

/** Today's date in Bangkok. */
export const bkkToday = (now: Date = new Date()): Ymd => ymdOfUtcMidnight(now.getTime() + OFFSET_MS)
export const addDays = (ymd: Ymd, n: number): Ymd => ymdOfUtcMidnight(utcMidnightOf(ymd) + n * DAY_MS)
/** 0 = Sunday … 6 = Saturday */
export const weekdayOf = (ymd: Ymd): number => new Date(utcMidnightOf(ymd)).getUTCDay()
export const daysBetween = (a: Ymd, b: Ymd) => Math.round((utcMidnightOf(b) - utcMidnightOf(a)) / DAY_MS)

/** Bangkok date + minute → UTC instant. */
export const toInstant = (ymd: Ymd, minute: number): Date => new Date(utcMidnightOf(ymd) + minute * 60_000 - OFFSET_MS)
/** UTC instant → Bangkok date + minute. */
export function fromInstant(d: Date | string): { ymd: Ymd; minute: number } {
  const local = new Date(d).getTime() + OFFSET_MS
  const ymd = ymdOfUtcMidnight(local - (((local % DAY_MS) + DAY_MS) % DAY_MS))
  return { ymd, minute: Math.round((local - utcMidnightOf(ymd)) / 60_000) }
}

/** 420 → "07:00", 1440 → "24:00" */
export const fmtMinute = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`
/** "07:00" → 420 */
export function parseMinute(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim())
  if (!m) return null
  const v = Number(m[1]) * 60 + Number(m[2])
  return v >= 0 && v <= 1440 && Number(m[2]) < 60 ? v : null
}
