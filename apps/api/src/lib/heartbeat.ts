import { prisma } from '../db.ts'
import { env } from '../env.ts'

/**
 * Record that a background job or webhook ran (Staff area → System status). Never throws.
 * A success right after another success is written at most every 30 s (the message job
 * runs every 10 s); a failure, or the first success after one, always at once.
 */
const last = new Map<string, { at: number; ok: boolean }>()
const QUIET_MS = 30_000

export async function beat(name: string, error?: unknown) {
  const ok = error === undefined
  const now = new Date()
  const prev = last.get(name)
  if (ok && prev?.ok && now.getTime() - prev.at < QUIET_MS) return
  last.set(name, { at: now.getTime(), ok })
  const message = ok ? null : (error instanceof Error ? error.message : String(error)).slice(0, 500)
  const data = ok
    ? { lastAt: now, lastOkAt: now, version: env.APP_VERSION }
    : { lastAt: now, lastErrorAt: now, lastError: message, version: env.APP_VERSION }
  try {
    await prisma.heartbeat.upsert({ where: { name }, create: { name, ...data }, update: data })
  } catch (err) {
    last.delete(name)
    console.error(`heartbeat: ${name} not recorded`, (err as Error).message)
  }
}

/** Forget the throttle (tests). */
export const resetBeats = () => last.clear()
