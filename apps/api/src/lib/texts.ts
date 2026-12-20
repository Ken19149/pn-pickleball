/**
 * UI texts changed in Staff area → Texts (SPEC §11). The browser loads them from
 * /api/public/texts; on the server they are kept in memory for emails and LINE messages.
 * Each process (API, worker) reloads them every 30 s, and the API at once after an edit.
 */
import { DEFAULT_TEXTS, isLocale, text, type Locale, type TextKey, type TextOverrides } from '@pnpb/shared'
import { prisma } from '../db.ts'

let snapshot: { overrides: TextOverrides; version: string } = { overrides: {}, version: '0' }

export const textOverrides = () => snapshot.overrides
export const textVersion = () => snapshot.version

export async function reloadTextOverrides() {
  const rows = await prisma.textOverride.findMany()
  const overrides: TextOverrides = {}
  for (const r of rows) {
    // Keys removed from the code since are kept in the database but no longer used.
    if (!isLocale(r.locale) || DEFAULT_TEXTS.th[r.key as TextKey] == null) continue
    ;(overrides[r.locale] ??= {})[r.key as TextKey] = r.value
  }
  const latest = rows.reduce((n, r) => Math.max(n, r.updatedAt.getTime()), 0)
  snapshot = { overrides, version: `${rows.length}-${latest}` }
  return snapshot
}

let timer: NodeJS.Timeout | null = null
/** Load now and keep in step (server and worker start-up). */
export async function startTextSync() {
  await reloadTextOverrides().catch((err) => console.error('texts: could not load overrides', err))
  timer ??= setInterval(() => void reloadTextOverrides().catch(() => {}), 30_000)
  timer.unref()
}

/** Text in one language, with staff edits applied. */
export function serverText(locale: Locale, key: TextKey, vars?: Record<string, string | number>) {
  return text(locale, key, vars, snapshot.overrides)
}

