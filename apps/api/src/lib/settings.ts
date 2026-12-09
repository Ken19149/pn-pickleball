import { INTEGRATION_SETTINGS, settingDefault, type IntegrationKey } from '@pnpb/shared'
import { prisma } from '../db.ts'
import { decrypt, encrypt } from './crypto.ts'

/**
 * System settings stored in the database (per environment). Secrets are encrypted
 * and never returned to the browser. Small in-memory cache; a write clears it in this
 * process, and entries expire after 30 s so the worker container sees changes too.
 */
const TTL_MS = 30_000
const cache = new Map<string, { value: string | null; at: number }>()
const listeners = new Set<(key: string) => void>()

export function onSettingChange(fn: (key: string) => void) {
  listeners.add(fn)
}

export async function getSetting(key: IntegrationKey | string): Promise<string | null> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value
  const row = await prisma.setting.findUnique({ where: { key } })
  let value: string | null = null
  if (row) {
    if (row.isSecret) value = row.encrypted ? decrypt(row.encrypted) : null
    else value = row.value == null ? null : String(row.value)
  }
  if (value == null || value === '') value = settingDefault(key)
  cache.set(key, { value, at: Date.now() })
  return value
}

export async function setSetting(key: string, value: string | null, updatedBy: string | null) {
  const def = INTEGRATION_SETTINGS.find((d) => d.key === key)
  const isSecret = def?.secret ?? false
  const data = isSecret
    ? { isSecret, encrypted: value ? encrypt(value) : null, value: undefined, updatedBy }
    : { isSecret, value: value ?? undefined, encrypted: null, updatedBy }
  await prisma.setting.upsert({ where: { key }, create: { key, ...data }, update: data })
  cache.delete(key)
  for (const fn of listeners) fn(key)
}

/** Status of every integration setting, safe to send to the admin page. */
export async function integrationStatus() {
  const rows = await prisma.setting.findMany({
    where: { key: { in: INTEGRATION_SETTINGS.map((d) => d.key) } },
  })
  const users = await prisma.user.findMany({
    where: { id: { in: rows.map((r) => r.updatedBy).filter((x): x is string => !!x) } },
    select: { id: true, name: true },
  })
  return INTEGRATION_SETTINGS.map((def) => {
    const row = rows.find((r) => r.key === def.key)
    const isSet = !!row && (def.secret ? !!row.encrypted : row.value != null && row.value !== '')
    return {
      ...def,
      isSet,
      value: def.secret ? null : row?.value == null ? null : String(row.value),
      updatedAt: row?.updatedAt ?? null,
      updatedBy: users.find((u) => u.id === row?.updatedBy)?.name ?? null,
    }
  })
}
