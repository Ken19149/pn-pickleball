import { execFile } from 'node:child_process'
import { mkdir, readdir, stat, statfs, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { parseBackupName, type BackupDto, type BackupsDto, type RestoreResult } from '@pnpb/shared'
import { env } from './env.ts'
import { ApiError } from './lib/errors.ts'

const run = promisify(execFile)

/** File name: <env>-<kind>-YYYYMMDD-HHMMSS.dump (UTC). */
function fileName(kind: string, at = new Date()) {
  const ts = at.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  return `${env.PNPB_ENV}-${kind}-${ts}.dump`
}

/** One backup or restore at a time in this process (the API). */
let busy: 'backup' | 'restore' | null = null
export const backupBusy = () => busy

async function exclusive<T>(what: 'backup' | 'restore', fn: () => Promise<T>): Promise<T> {
  if (busy) throw new ApiError(409, 'BACKUP_BUSY')
  busy = what
  try {
    return await fn()
  } finally {
    busy = null
  }
}

/** pg_dump's error text, without the database URL (it carries the password). */
function pgError(err: unknown) {
  const e = err as { stderr?: string; message?: string }
  return String(e.stderr || e.message || err)
    .replaceAll(env.DATABASE_URL, '<database>')
    .trim()
    .slice(0, 2000)
}

async function dump(kind: string) {
  await mkdir(env.BACKUP_DIR, { recursive: true })
  const name = fileName(kind)
  const file = join(env.BACKUP_DIR, name)
  try {
    await run('pg_dump', ['--format=custom', '--no-owner', `--file=${file}`, env.DATABASE_URL])
  } catch (err) {
    await unlink(file).catch(() => {})
    throw new ApiError(500, 'BACKUP_FAILED', pgError(err))
  }
  const { size } = await stat(file)
  console.log(`backup: wrote ${file} (${(size / 1024).toFixed(0)} KiB)`)
  return { name, file, size }
}

/** The worker's nightly backup and `node dist/worker.js backup` (no lock: other process). */
export async function createBackup(kind: 'scheduled' | 'manual' = 'scheduled') {
  return dump(kind)
}

/** Staff area → "Back up now". */
export const backupNow = () => exclusive('backup', () => dump('manual'))

export async function listBackups(): Promise<BackupDto[]> {
  const names = await readdir(env.BACKUP_DIR).catch(() => [] as string[])
  const out: BackupDto[] = []
  for (const name of names) {
    const p = parseBackupName(name, env.PNPB_ENV)
    if (!p) continue
    const s = await stat(join(env.BACKUP_DIR, name)).catch(() => null)
    if (s?.isFile()) out.push({ name, kind: p.kind, at: p.at.toISOString(), size: s.size })
  }
  return out.sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name))
}

/** Path of a backup by name; only our own file names, never a path from outside. */
export async function backupFile(name: string) {
  if (!parseBackupName(name, env.PNPB_ENV)) throw new ApiError(404, 'NOT_FOUND')
  const file = join(env.BACKUP_DIR, name)
  const s = await stat(file).catch(() => null)
  if (!s?.isFile()) throw new ApiError(404, 'NOT_FOUND')
  return { file, size: s.size }
}

export async function backupsOverview(now = new Date()): Promise<BackupsDto> {
  const backups = await listBackups()
  const disk = await statfs(env.BACKUP_DIR).catch(() => null)
  return {
    env: env.PNPB_ENV,
    backups,
    keepDaily: env.BACKUP_KEEP_DAILY,
    keepWeekly: env.BACKUP_KEEP_WEEKLY,
    nextScheduledAt: new Date(now.getTime() + msUntilNextBackup(now)).toISOString(),
    lastScheduledAt: backups.find((b) => b.kind === 'scheduled')?.at ?? null,
    diskFree: disk ? disk.bavail * disk.bsize : null,
    diskTotal: disk ? disk.blocks * disk.bsize : null,
    running: busy,
  }
}

export const BACKUP_HOUR_BANGKOK = 3 // 03:00 Asia/Bangkok (UTC+7, no DST)

export function msUntilNextBackup(now = new Date()) {
  const next = new Date(now)
  next.setUTCHours((BACKUP_HOUR_BANGKOK - 7 + 24) % 24, 0, 0, 0)
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1)
  return next.getTime() - now.getTime()
}

/** Empty the database, load a dump into it, then bring the tables up to this version. */
async function load(file: string) {
  // A clean schema first: `pg_restore --clean` cannot drop tables a newer version added,
  // and an older backup would then fail to load.
  const { prisma } = await import('./db.ts')
  await prisma.$transaction([
    prisma.$executeRawUnsafe(`SET LOCAL lock_timeout = '30s'`),
    prisma.$executeRawUnsafe('DROP SCHEMA public CASCADE'),
    prisma.$executeRawUnsafe('CREATE SCHEMA public'),
  ])
  await run('pg_restore', ['--no-owner', '--single-transaction', '--exit-on-error', `--dbname=${env.DATABASE_URL}`, file])
}

async function migrate() {
  await run(join(process.cwd(), 'node_modules/.bin/prisma'), ['migrate', 'deploy'], { cwd: process.cwd(), env: process.env })
}

/**
 * Replace the whole database with a backup. A safety backup of the current state comes
 * first; if loading fails, that safety backup is put back. Everything else in this
 * process waits (503 MAINTENANCE) while it runs.
 */
export function restoreBackup(name: string): Promise<RestoreResult> {
  return exclusive('restore', async () => {
    const { file } = await backupFile(name)
    const safety = await dump('pre-restore')
    try {
      await load(file)
    } catch (err) {
      const why = pgError(err)
      console.error(`restore: ${name} failed, putting ${safety.name} back`, why)
      try {
        await load(safety.file)
        await migrate()
      } catch (err2) {
        console.error('restore: putting the safety backup back failed', pgError(err2))
        throw new ApiError(500, 'RESTORE_FAILED', `${why}\n\nThe safety backup ${safety.name} could not be put back either: ${pgError(err2)}`)
      }
      throw new ApiError(500, 'RESTORE_FAILED', why)
    }
    try {
      await migrate()
    } catch (err) {
      throw new ApiError(500, 'RESTORE_FAILED', `Restored, but bringing the tables up to this version failed: ${pgError(err)}`)
    }
    console.log(`restore: ${name} restored (safety backup ${safety.name})`)
    return { restored: name, safety: safety.name }
  })
}

/**
 * Retention for scheduled backups: keep the newest N daily dumps, plus the newest
 * dump of each of the last M ISO weeks. Manual / pre-deploy / pre-restore dumps are
 * never deleted automatically.
 */
export async function pruneBackups() {
  const prefix = `${env.PNPB_ENV}-scheduled-`
  const files = (await readdir(env.BACKUP_DIR)).filter((f) => f.startsWith(prefix)).sort().reverse()
  const keep = new Set(files.slice(0, env.BACKUP_KEEP_DAILY))
  const weeks = new Set<string>()
  for (const f of files) {
    const d = f.slice(prefix.length, prefix.length + 8) // YYYYMMDD
    const date = new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T00:00:00Z`)
    const week = isoWeek(date)
    if (!weeks.has(week) && weeks.size < env.BACKUP_KEEP_WEEKLY) {
      weeks.add(week)
      keep.add(f)
    }
  }
  for (const f of files) {
    if (!keep.has(f)) {
      await unlink(join(env.BACKUP_DIR, f))
      console.log(`backup: pruned ${f}`)
    }
  }
}

function isoWeek(date: Date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const day = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - day)
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1)
  return `${d.getUTCFullYear()}-W${Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7)}`
}
