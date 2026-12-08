import { execFile } from 'node:child_process'
import { mkdir, readdir, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { env } from './env.ts'

const run = promisify(execFile)

/** File name: <env>-<kind>-YYYYMMDD-HHMMSS.dump (UTC). */
function fileName(kind: string, at = new Date()) {
  const ts = at.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  return `${env.PNPB_ENV}-${kind}-${ts}.dump`
}

export async function createBackup(kind: 'scheduled' | 'manual' = 'scheduled') {
  await mkdir(env.BACKUP_DIR, { recursive: true })
  const file = join(env.BACKUP_DIR, fileName(kind))
  await run('pg_dump', ['--format=custom', '--no-owner', `--file=${file}`, env.DATABASE_URL])
  const { size } = await stat(file)
  console.log(`backup: wrote ${file} (${(size / 1024).toFixed(0)} KiB)`)
  return { file, size }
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
