import { readFile } from 'node:fs/promises'
import type { ChannelStats, SystemStatusDto } from '@pnpb/shared'
import { backupsOverview } from '../backup.ts'
import { prisma } from '../db.ts'
import { env } from '../env.ts'
import { getSetting } from './settings.ts'

const startedAt = new Date()

/** The container's memory limit (cgroup v2), or null outside a container / no limit. */
async function memoryLimitMb() {
  const raw = await readFile('/sys/fs/cgroup/memory.max', 'utf8').catch(() => 'max')
  const n = Number(raw.trim())
  return Number.isFinite(n) && n > 0 ? Math.round(n / 1048576) : null
}

async function database() {
  const t = performance.now()
  try {
    const [row] = await prisma.$queryRaw<{ size: bigint; version: string }[]>`SELECT pg_database_size(current_database()) AS size, current_setting('server_version') AS version`
    return { ok: true, ms: Math.round(performance.now() - t), sizeBytes: Number(row!.size), version: row!.version.split(' ')[0]! }
  } catch {
    return { ok: false, ms: Math.round(performance.now() - t), sizeBytes: null, version: null }
  }
}

async function channel(name: 'line' | 'email', configured: boolean, now: Date): Promise<ChannelStats> {
  const since = new Date(now.getTime() - 86_400_000)
  const [pending, oldest, sent24h, failed24h, lastFailed] = await Promise.all([
    prisma.notification.count({ where: { channel: name, status: 'pending' } }),
    prisma.notification.findFirst({ where: { channel: name, status: 'pending', sendAfter: { lte: now } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    prisma.notification.count({ where: { channel: name, status: 'sent', sentAt: { gte: since } } }),
    prisma.notification.count({ where: { channel: name, status: 'failed', createdAt: { gte: since } } }),
    // A message still being retried also carries its last error
    prisma.notification.findFirst({ where: { channel: name, error: { not: null }, status: { in: ['failed', 'pending'] } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, error: true } }),
  ])
  return {
    configured,
    pending,
    oldestPendingAt: oldest?.createdAt.toISOString() ?? null,
    sent24h,
    failed24h,
    lastFailedAt: lastFailed?.createdAt.toISOString() ?? null,
    lastError: lastFailed?.error ?? null,
  }
}

export async function systemStatus(now = new Date()): Promise<SystemStatusDto> {
  const [db, heartbeats, backups, key, whsec, lineToken, lineId, resend, lastPayment, limit] = await Promise.all([
    database(),
    prisma.heartbeat.findMany({ orderBy: { name: 'asc' } }).catch(() => []),
    backupsOverview(now, { remote: false }).catch(() => null),
    getSetting('stripe.secretKey').catch(() => null),
    getSetting('stripe.webhookSecret').catch(() => null),
    getSetting('line.messagingToken').catch(() => null),
    getSetting('line.channelId').catch(() => null),
    getSetting('resend.apiKey').catch(() => null),
    prisma.payment.findFirst({ where: { status: 'succeeded', provider: 'stripe' }, orderBy: { paidAt: 'desc' }, select: { paidAt: true } }).catch(() => null),
    memoryLimitMb(),
  ])
  const [line, email] = db.ok
    ? await Promise.all([channel('line', !!lineToken, now), channel('email', !!resend, now)])
    : [null, null]
  const empty = (configured: boolean): ChannelStats => ({ configured, pending: 0, oldestPendingAt: null, sent24h: 0, failed24h: 0, lastFailedAt: null, lastError: null })
  return {
    env: env.PNPB_ENV,
    now: now.toISOString(),
    api: {
      version: env.APP_VERSION,
      startedAt: startedAt.toISOString(),
      memoryMb: Math.round(process.memoryUsage().rss / 1048576),
      memoryLimitMb: limit,
      node: process.versions.node,
    },
    db,
    heartbeats: heartbeats.map((h) => ({
      name: h.name,
      lastAt: h.lastAt.toISOString(),
      lastOkAt: h.lastOkAt?.toISOString() ?? null,
      lastErrorAt: h.lastErrorAt?.toISOString() ?? null,
      lastError: h.lastError,
      version: h.version,
    })),
    backups: {
      lastAt: backups?.backups.find((b) => b.local)?.at ?? null,
      diskFree: backups?.diskFree ?? null,
      diskTotal: backups?.diskTotal ?? null,
      offsite: backups ? { configured: backups.offsite.configured, lastOkAt: backups.offsite.lastOkAt, lastErrorAt: backups.offsite.lastErrorAt, lastError: backups.offsite.lastError } : null,
    },
    line: { ...(line ?? empty(!!lineToken)), login: !!lineId },
    email: email ?? empty(!!resend),
    payments: {
      configured: !!key,
      mode: key ? (/^(sk|rk)_live_/.test(key) ? 'live' : 'test') : null,
      webhookSecret: !!whsec,
      lastPaymentAt: lastPayment?.paidAt?.toISOString() ?? null,
    },
  }
}
