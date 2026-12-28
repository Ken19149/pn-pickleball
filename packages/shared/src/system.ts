/** Staff area → System status (office, admin). */
export type HeartbeatDto = {
  name: string
  lastAt: string
  lastOkAt: string | null
  lastErrorAt: string | null
  lastError: string | null
  version: string | null
}

export type ChannelStats = {
  configured: boolean
  pending: number
  /** Oldest message still waiting to be sent (and due) */
  oldestPendingAt: string | null
  sent24h: number
  failed24h: number
  lastFailedAt: string | null
  lastError: string | null
}

export type SystemStatusDto = {
  env: string
  now: string
  api: { version: string; startedAt: string; memoryMb: number; memoryLimitMb: number | null; node: string }
  db: { ok: boolean; ms: number; sizeBytes: number | null; version: string | null }
  /** Background jobs, written by the worker; webhook.stripe by the API */
  heartbeats: HeartbeatDto[]
  backups: {
    lastAt: string | null
    diskFree: number | null
    diskTotal: number | null
    /** Copies in Cloudflare R2 (the worker copies every hour) */
    offsite: { configured: boolean; lastOkAt: string | null; lastErrorAt: string | null; lastError: string | null } | null
  }
  line: ChannelStats & { login: boolean }
  email: ChannelStats
  payments: {
    configured: boolean
    /** From the key: sk_live_ / rk_live_ → live */
    mode: 'test' | 'live' | null
    webhookSecret: boolean
    lastPaymentAt: string | null
  }
}

/** How often each worker job runs, in seconds (a job is late after 3 × this, at least 3 min). */
export const JOB_EVERY: Record<string, number> = {
  'job.holds': 60,
  'job.reminders': 60,
  'job.notifications': 10,
  'job.tickets': 15 * 60,
  'job.backup': 24 * 3600,
}
export const WORKER_JOBS = ['job.holds', 'job.reminders', 'job.notifications', 'job.tickets', 'job.backup'] as const
