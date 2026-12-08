/**
 * Background jobs. Runs as its own container (same image as the API).
 * M1: nightly database backup. Later: expire unpaid holds, reminders, R2 upload.
 */
import { createBackup, pruneBackups } from './backup.ts'
import { prisma } from './db.ts'
import { env } from './env.ts'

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

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, async () => {
    clearTimeout(timer)
    await prisma.$disconnect()
    process.exit(0)
  })
}
