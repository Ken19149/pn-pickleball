import { execFile } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, readdir, rename, stat, statfs, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import {
  parseBackupName,
  type BackupDto,
  type BackupNowResult,
  type BackupsDto,
  type OffsiteStatus,
  type OffsiteSyncResult,
  type RestoreResult,
} from '@pnpb/shared'
import { env } from './env.ts'
import { ApiError } from './lib/errors.ts'
import { beat } from './lib/heartbeat.ts'
import { isLocked, r2Config, r2Delete, r2Get, r2List, r2Put, type R2Config } from './lib/r2.ts'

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
  // Written under another name first, so a half-written dump is never listed or copied off-site.
  const part = `${file}.part`
  try {
    await run('pg_dump', ['--format=custom', '--no-owner', `--file=${part}`, env.DATABASE_URL])
    await rename(part, file)
  } catch (err) {
    await unlink(part).catch(() => {})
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

/** Staff area → "Back up now": the dump, then straight away its off-site copy (if R2 is set up). */
export const backupNow = () =>
  exclusive('backup', async (): Promise<BackupNowResult> => {
    const b = await dump('manual')
    const cfg = await r2Config()
    if (!cfg) return { name: b.name, offsite: 'off' }
    try {
      await upload(cfg, b.name)
      await beat('job.offsite')
      return { name: b.name, offsite: 'copied' }
    } catch (err) {
      await beat('job.offsite', err)
      return { name: b.name, offsite: 'failed', offsiteError: errText(err) }
    }
  })

type LocalBackup = Omit<BackupDto, 'local' | 'offsite'>

async function localBackups(): Promise<LocalBackup[]> {
  const names = await readdir(env.BACKUP_DIR).catch(() => [] as string[])
  const out: LocalBackup[] = []
  for (const name of names) {
    const p = parseBackupName(name, env.PNPB_ENV)
    if (!p) continue
    const s = await stat(join(env.BACKUP_DIR, name)).catch(() => null)
    if (s?.isFile()) out.push({ name, kind: p.kind, at: p.at.toISOString(), size: s.size })
  }
  return out.sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name))
}

/** Backups on this server and in R2, newest first. */
export async function listBackups({ remote: checkRemote = true } = {}): Promise<{ backups: BackupDto[]; offsite: OffsiteStatus }> {
  const [local, cfg, hb] = await Promise.all([localBackups(), r2Config(), offsiteHeartbeat()])
  const offsite: OffsiteStatus = { configured: !!cfg, bucket: cfg?.bucket ?? null, error: null, ...hb }
  let remote: Map<string, number> | null = null
  if (cfg && checkRemote) {
    try {
      remote = await remoteBackups(cfg)
    } catch (err) {
      offsite.error = errText(err)
    }
  }
  const backups: BackupDto[] = local.map((b) => ({ ...b, local: true, offsite: remote ? remote.get(b.name) === b.size : null }))
  for (const [name, size] of remote ?? []) {
    const p = parseBackupName(name, env.PNPB_ENV)
    if (p && !local.some((b) => b.name === name)) backups.push({ name, kind: p.kind, at: p.at.toISOString(), size, local: false, offsite: true })
  }
  backups.sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name))
  return { backups, offsite }
}

// ------------------------------------------------------------------ off-site (Cloudflare R2)

/** Each environment in its own folder, so one bucket can hold staging and production. */
const remoteKey = (name: string) => `${env.PNPB_ENV}/${name}`
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500)
/** A single PUT; past this, R2 wants a multipart upload (not built: the database is far smaller). */
const MAX_UPLOAD = 4 * 1024 ** 3

async function offsiteHeartbeat() {
  const { prisma } = await import('./db.ts')
  const h = await prisma.heartbeat.findUnique({ where: { name: 'job.offsite' } }).catch(() => null)
  return { lastOkAt: h?.lastOkAt?.toISOString() ?? null, lastErrorAt: h?.lastErrorAt?.toISOString() ?? null, lastError: h?.lastError ?? null }
}

/** name → size of our backups in R2 */
async function remoteBackups(cfg: R2Config) {
  const out = new Map<string, number>()
  for (const o of await r2List(cfg, `${env.PNPB_ENV}/`)) {
    const name = o.key.slice(env.PNPB_ENV.length + 1)
    if (parseBackupName(name, env.PNPB_ENV)) out.set(name, o.size)
  }
  return out
}

async function upload(cfg: R2Config, name: string) {
  const file = join(env.BACKUP_DIR, name)
  const { size } = await stat(file)
  if (size > MAX_UPLOAD) throw new Error(`${name} is too large for one upload (${size} bytes)`)
  await r2Put(cfg, remoteKey(name), await readFile(file))
  console.log(`backup: copied ${name} to R2 (${cfg.bucket})`)
}

/**
 * Copy every backup that is not in R2 yet (or arrived incomplete), then apply the nightly
 * retention to R2 on its own: what was deleted on this server is not deleted there.
 * Files changed in the last minute are left for the next run (a dump may still be written
 * by ./pnpb on the host).
 */
export async function syncOffsite(now = new Date()): Promise<OffsiteSyncResult | null> {
  const cfg = await r2Config()
  if (!cfg) return null
  const remote = await remoteBackups(cfg)
  const copied: string[] = []
  for (const b of await localBackups()) {
    if (remote.get(b.name) === b.size) continue
    const s = await stat(join(env.BACKUP_DIR, b.name)).catch(() => null)
    if (!s || now.getTime() - s.mtimeMs < 60_000) continue
    await upload(cfg, b.name)
    remote.set(b.name, b.size)
    copied.push(b.name)
  }
  const keep = scheduledToKeep([...remote.keys()])
  const removed: string[] = []
  for (const name of remote.keys()) {
    if (name.startsWith(`${env.PNPB_ENV}-scheduled-`) && !keep.has(name)) {
      // A bucket lock rule (docs/SETUP.md) keeps recent objects: try again on a later run.
      if (await deleteUnlessLocked(cfg, remoteKey(name))) {
        removed.push(name)
        console.log(`backup: removed old ${name} from R2`)
      }
    }
  }
  // Files left by "Test connection" while a bucket lock kept them
  for (const o of await r2List(cfg, `${env.PNPB_ENV}/${TEST_FILE}`)) await deleteUnlessLocked(cfg, o.key)
  return { copied, removed }
}

const TEST_FILE = 'connection-test-'

/** false when a bucket lock rule still protects the object */
async function deleteUnlessLocked(cfg: R2Config, key: string) {
  try {
    await r2Delete(cfg, key)
    return true
  } catch (err) {
    if (isLocked(err)) return false
    throw err
  }
}

/** "Copy off-site now" on the Backups page: not while a backup or restore runs in this process. */
export const syncOffsiteNow = () =>
  exclusive('backup', async () => {
    try {
      const r = await syncOffsite()
      if (r) await beat('job.offsite')
      return r
    } catch (err) {
      await beat('job.offsite', err)
      throw new ApiError(500, 'BACKUP_FAILED', errText(err))
    }
  })

/** Bring a backup that is only in R2 back onto this server, so it can be restored or downloaded. */
export const fetchFromOffsite = (name: string) =>
  exclusive('backup', async () => {
    if (!parseBackupName(name, env.PNPB_ENV)) throw new ApiError(404, 'NOT_FOUND')
    const file = join(env.BACKUP_DIR, name)
    if (await stat(file).catch(() => null)) return { name }
    const cfg = await r2Config()
    if (!cfg) throw new ApiError(404, 'NOT_FOUND')
    const remote = await remoteBackups(cfg)
    if (!remote.has(name)) throw new ApiError(404, 'NOT_FOUND')
    await mkdir(env.BACKUP_DIR, { recursive: true })
    const part = `${file}.part`
    try {
      const res = await r2Get(cfg, remoteKey(name))
      await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), createWriteStream(part))
      const { size } = await stat(part)
      if (size !== remote.get(name)) throw new Error(`incomplete download: ${size} of ${remote.get(name)} bytes`)
      await rename(part, file)
    } catch (err) {
      await unlink(part).catch(() => {})
      throw new ApiError(500, 'BACKUP_FAILED', errText(err))
    }
    console.log(`backup: fetched ${name} from R2`)
    return { name }
  })

/** Admin → Integrations → Test: write, list and delete a small file in the bucket. */
export async function testOffsite(): Promise<{ ok: boolean; message: string }> {
  const cfg = await r2Config()
  if (!cfg) return { ok: false, message: 'Account ID, bucket, Access Key ID and Secret Access Key are all needed' }
  const key = `${env.PNPB_ENV}/${TEST_FILE}${Date.now()}.txt`
  try {
    await r2Put(cfg, key, Buffer.from('PN Pickleball connection test — safe to delete\n'))
    const found = (await r2List(cfg, `${env.PNPB_ENV}/`)).some((o) => o.key === key)
    const deleted = await deleteUnlessLocked(cfg, key)
    if (!found) return { ok: false, message: 'The test file was written but could not be listed: give the token Object Read & Write' }
    const n = (await remoteBackups(cfg)).size
    const where = `${cfg.bucket}/${env.PNPB_ENV}/`
    return {
      ok: true,
      message: deleted
        ? `R2 accepted the keys: wrote, listed and deleted a test file in ${where} · ${n} backup(s) there now`
        : `R2 accepted the keys: wrote and listed a test file in ${where}. The bucket lock keeps it for now; it is removed once the lock ends · ${n} backup(s) there now`,
    }
  } catch (err) {
    return { ok: false, message: errText(err) }
  }
}

/** Path of a backup by name; only our own file names, never a path from outside. */
export async function backupFile(name: string) {
  if (!parseBackupName(name, env.PNPB_ENV)) throw new ApiError(404, 'NOT_FOUND')
  const file = join(env.BACKUP_DIR, name)
  const s = await stat(file).catch(() => null)
  if (!s?.isFile()) throw new ApiError(404, 'NOT_FOUND')
  return { file, size: s.size }
}

/** `remote: false` skips listing R2 (System status refreshes often). */
export async function backupsOverview(now = new Date(), opts: { remote?: boolean } = {}): Promise<BackupsDto> {
  const { backups, offsite } = await listBackups(opts)
  const disk = await statfs(env.BACKUP_DIR).catch(() => null)
  return {
    env: env.PNPB_ENV,
    backups,
    offsite,
    keepDaily: env.BACKUP_KEEP_DAILY,
    keepWeekly: env.BACKUP_KEEP_WEEKLY,
    nextScheduledAt: new Date(now.getTime() + msUntilNextBackup(now)).toISOString(),
    lastScheduledAt: backups.find((b) => b.kind === 'scheduled' && b.local)?.at ?? null,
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
  const files = (await readdir(env.BACKUP_DIR)).filter((f) => parseBackupName(f, env.PNPB_ENV)?.kind === 'scheduled')
  const keep = scheduledToKeep(files)
  for (const f of files) {
    if (f.startsWith(prefix) && !keep.has(f)) {
      await unlink(join(env.BACKUP_DIR, f))
      console.log(`backup: pruned ${f}`)
    }
  }
}

/** Of these file names, the scheduled backups to keep: newest N daily + newest of each of the last M weeks. */
export function scheduledToKeep(names: string[]) {
  const prefix = `${env.PNPB_ENV}-scheduled-`
  const files = names.filter((f) => f.startsWith(prefix)).sort().reverse()
  const keep = new Set(files.slice(0, env.BACKUP_KEEP_DAILY))
  const weeks = new Set<string>()
  for (const f of files) {
    const d = f.slice(prefix.length, prefix.length + 8) // YYYYMMDD
    const week = isoWeek(new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T00:00:00Z`))
    if (!weeks.has(week) && weeks.size < env.BACKUP_KEEP_WEEKLY) {
      weeks.add(week)
      keep.add(f)
    }
  }
  return keep
}

function isoWeek(date: Date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const day = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - day)
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1)
  return `${d.getUTCFullYear()}-W${Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7)}`
}
