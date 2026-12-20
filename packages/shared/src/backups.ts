/** Database backups (Staff area → Backups, admin only). */
export const BACKUP_KINDS = ['scheduled', 'manual', 'pre-deploy', 'pre-restore'] as const
export type BackupKind = (typeof BACKUP_KINDS)[number]

export type BackupDto = {
  /** File name: <env>-<kind>-YYYYMMDD-HHMMSS.dump (UTC) */
  name: string
  kind: BackupKind
  at: string
  size: number
}

export type BackupsDto = {
  env: string
  backups: BackupDto[]
  keepDaily: number
  keepWeekly: number
  nextScheduledAt: string
  /** null: no nightly backup yet */
  lastScheduledAt: string | null
  /** Bytes; null when the folder cannot be measured */
  diskFree: number | null
  diskTotal: number | null
  /** A backup or restore is running right now */
  running: 'backup' | 'restore' | null
}

export type RestoreResult = { restored: string; safety: string }

/** Parse a backup file name; null if it is not one of ours for this environment. */
export function parseBackupName(name: string, env: string): { kind: BackupKind; at: Date } | null {
  const m = /^([a-z]+)-(scheduled|manual|pre-deploy|pre-restore)-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.dump$/.exec(name)
  if (!m || m[1] !== env) return null
  const [, , kind, y, mo, d, h, mi, s] = m
  const at = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`)
  return Number.isNaN(at.getTime()) ? null : { kind: kind as BackupKind, at }
}
