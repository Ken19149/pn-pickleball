/**
 * Background jobs. Runs as its own container (same image as the API).
 * Nightly database backup; every minute: release unpaid holds (cancelling open PromptPay
 * QRs first) and queue reminders; every 10 s: send queued LINE / email messages.
 */
import { createBackup, pruneBackups } from './backup.ts'
import { expireHolds } from './lib/booking.ts'
import { processNotifications, queueReminders } from './lib/notify.ts'
import { expireHoldsWithPayments } from './lib/payments.ts'
import { expireTickets } from './lib/tickets.ts'
import { prisma } from './db.ts'
import { env } from './env.ts'
import { startTextSync } from './lib/texts.ts'

await startTextSync() // staff-edited texts for emails and LINE messages

const BACKUP_HOUR_BANGKOK = 3 // 03:00 Asia/Bangkok (UTC+7, no DST)

function msUntilNextBackup(now = new Date()) {
  const next = new Date(now)
  next.setUTCHours((BACKUP_HOUR_BANGKOK - 7 + 24) % 24, 0, 0, 0)
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1)
  return next.getTime() - now.getTime()
}

let timer: NodeJS.Timeout | undefined

function scheduleBackup() {
  const ms = msUntilNextBackup()
  console.log(`worker: next backup in ${(ms / 3_600_000).toFixed(1)} h`)
  timer = setTimeout(async () => {
    try {
      await createBackup('scheduled')
      await pruneBackups()
    } catch (err) {
      console.error('worker: backup failed', err)
    }
    scheduleBackup()
  }, ms)
}

// `node dist/worker.js backup` → one manual backup and exit.
if (process.argv[2] === 'backup') {
  await createBackup('manual')
  process.exit(0)
}

console.log(`pnpb-worker (${env.PNPB_ENV}, ${env.APP_VERSION}) started`)
scheduleBackup()

/** Run a job on an interval, never two runs of the same job at once. */
function every(ms: number, name: string, job: () => Promise<unknown>) {
  let running = false
  return setInterval(async () => {
    if (running) return
    running = true
    try {
      await job()
    } catch (err) {
      console.error(`worker: ${name} failed`, err)
    } finally {
      running = false
    }
  }, ms)
}

const timers = [
  every(60_000, 'holds', async () => {
    const n = (await expireHolds()) + (await expireHoldsWithPayments())
    if (n) console.log(`worker: released ${n} expired hold(s)`)
  }),
  every(60_000, 'reminders', async () => {
    const n = await queueReminders()
    if (n) console.log(`worker: queued ${n} reminder(s)`)
  }),
  every(10_000, 'notifications', () => processNotifications()),
  every(15 * 60_000, 'tickets', async () => {
    const n = await expireTickets()
    if (n) console.log(`worker: ${n} ticket(s) expired`)
  }),
]

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, async () => {
    clearTimeout(timer)
    timers.forEach(clearInterval)
    await prisma.$disconnect()
    process.exit(0)
  })
}
