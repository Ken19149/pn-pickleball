import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { JOB_EVERY, WORKER_JOBS, type ChannelStats, type HeartbeatDto, type SystemStatusDto, type TextKey } from '@pnpb/shared'
import { api } from '../../lib/api.ts'
import { errorKey } from '../../lib/errors.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { useMe } from '../../lib/queries.ts'
import { Alert, Button, PageTitle } from '../../components/ui.tsx'
import { CircleCheck, CircleMinus, CircleX, RefreshCw, TriangleAlert } from 'lucide-react'

type Level = 'ok' | 'warning' | 'error' | 'off'
type Row = { key: string; title: string; level: Level; lines: ReactNode[]; problem?: string }

const LEVEL: Record<Level, { label: TextKey; icon: typeof CircleCheck; cls: string }> = {
  ok: { label: 'system.level.ok', icon: CircleCheck, cls: 'text-green-800' },
  warning: { label: 'system.level.warning', icon: TriangleAlert, cls: 'text-amber-800' },
  error: { label: 'system.level.error', icon: CircleX, cls: 'text-red-800' },
  off: { label: 'system.level.off', icon: CircleMinus, cls: 'text-gray-700' },
}
const worst = (ls: Level[]): Level => (ls.includes('error') ? 'error' : ls.includes('warning') ? 'warning' : ls.every((l) => l === 'off') && ls.length ? 'off' : 'ok')
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0)
const WEB_VERSION = __APP_VERSION__

/** Office / admin: is everything working? (SPEC §12 Admin → System) */
export function System() {
  const { t } = useI18n()
  const f = useFormat()
  const { data: me } = useMe()
  const { data: d, error, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ['admin', 'system'],
    queryFn: () => api<SystemStatusDto>('/api/admin/system'),
    refetchInterval: 30_000,
  })
  if (error) return <Alert kind="error">{t(errorKey(error))}</Alert>
  if (!d) return <p>{t('common.loading')}</p>

  const now = ms(d.now)
  const rtf = new Intl.RelativeTimeFormat(f.tag, { numeric: 'auto' })
  const ago = (iso: string) => {
    const s = Math.round((ms(iso) - now) / 1000)
    const a = Math.abs(s)
    if (a < 60) return rtf.format(s, 'second')
    if (a < 3600) return rtf.format(Math.round(s / 60), 'minute')
    if (a < 86_400) return rtf.format(Math.round(s / 3600), 'hour')
    return rtf.format(Math.round(s / 86_400), 'day')
  }
  const when = (iso: string) => `${f.dateTime(iso)} (${ago(iso)})`
  const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toLocaleString(f.tag, { maximumFractionDigits: 1 })} GB` : `${Math.max(1, Math.round(b / 1e6)).toLocaleString(f.tag)} MB`)
  const beat = (name: string) => d.heartbeats.find((h) => h.name === name)
  const isAdmin = !!me?.permissions.includes('backup.manage')
  const rows: Row[] = []

  // Website and server
  {
    const lines: ReactNode[] = [
      t('system.versions', { web: WEB_VERSION, api: d.api.version }),
      t('system.runningSince', { at: when(d.api.startedAt) }),
    ]
    let level: Level = 'ok'
    let problem: string | undefined
    const differ = WEB_VERSION !== 'dev' && d.api.version !== 'dev' && WEB_VERSION !== d.api.version
    if (differ) {
      level = 'warning'
      problem = t('system.versionsDiffer')
    }
    if (d.api.memoryLimitMb) {
      lines.push(t('system.memory', { used: d.api.memoryMb, limit: d.api.memoryLimitMb }))
      if (d.api.memoryMb / d.api.memoryLimitMb > 0.85) {
        level = 'warning'
        problem = t('system.memoryHigh')
      }
    } else lines.push(t('system.memoryNoLimit', { used: d.api.memoryMb }))
    rows.push({ key: 'api', title: t('system.api'), level, lines, problem })
  }

  // Database
  rows.push(
    d.db.ok
      ? {
          key: 'db',
          title: t('system.db'),
          level: d.db.ms > 1000 ? 'warning' : 'ok',
          lines: [t('system.dbAnswers', { ms: d.db.ms }), ...(d.db.sizeBytes != null ? [t('system.dbSize', { size: size(d.db.sizeBytes), version: d.db.version ?? '' })] : [])],
          problem: d.db.ms > 1000 ? t('system.dbSlow') : undefined,
        }
      : { key: 'db', title: t('system.db'), level: 'error', lines: [], problem: t('system.dbDown') },
  )

  // Background jobs (worker)
  {
    const jobs = WORKER_JOBS.filter((n) => n !== 'job.backup').map((name) => jobRow(name, beat(name)))
    const level = worst(jobs.map((j) => j.level))
    const versions = new Set(d.heartbeats.filter((h) => h.name.startsWith('job.') && now - ms(h.lastAt) < 600_000).map((h) => h.version))
    const workerVersion = [...versions][0]
    const old = workerVersion && workerVersion !== d.api.version
    rows.push({
      key: 'worker',
      title: t('system.worker'),
      level: old && level === 'ok' ? 'warning' : level,
      problem: jobs.find((j) => j.problem)?.problem ?? (old ? t('system.workerVersion', { version: workerVersion }) : undefined),
      lines: jobs.map((j) => (
        <span key={j.name} className="flex flex-wrap gap-x-2">
          <Level level={j.level} small />
          <span className="font-medium">{t(`system.job.${j.name.slice(4)}` as TextKey)}</span>
          <span className="text-gray-700">{j.text}</span>
        </span>
      )),
    })
  }
  function jobRow(name: string, h: HeartbeatDto | undefined): { name: string; level: Level; text: string; problem?: string } {
    if (!h) return { name, level: 'error', text: t('system.jobNever'), problem: t('system.workerDown') }
    const failing = ms(h.lastErrorAt) > ms(h.lastOkAt)
    const late = now - ms(h.lastAt) > Math.max(3 * (JOB_EVERY[name] ?? 60), 180) * 1000
    if (late) return { name, level: 'error', text: t('system.jobLast', { ago: ago(h.lastAt) }), problem: t('system.workerDown') }
    if (failing) return { name, level: 'error', text: t('system.jobLast', { ago: ago(h.lastAt) }), problem: t('system.jobFailing', { error: h.lastError ?? '' }) }
    return { name, level: 'ok', text: t('system.jobLast', { ago: ago(h.lastAt) }) }
  }

  // Backups
  {
    const b = d.backups
    const job = beat('job.backup')
    const stale = !b.lastAt || now - ms(b.lastAt) > 26 * 3600_000
    const failing = job && ms(job.lastErrorAt) > ms(job.lastOkAt)
    const low = b.diskFree != null && b.diskTotal != null && (b.diskFree < 2e9 || b.diskFree / b.diskTotal < 0.1)
    // Off-site copies: the worker copies every hour, so more than 3 h without a good run is a problem.
    const o = b.offsite
    const offFailing = !!o?.configured && ms(o.lastErrorAt) > ms(o.lastOkAt)
    const offLate = !!o?.configured && !offFailing && (!o.lastOkAt || now - ms(o.lastOkAt) > 3 * 3600_000)
    const offMissing = !!o && !o.configured
    rows.push({
      key: 'backups',
      title: t('admin.nav.backups'),
      level: stale || failing || offFailing ? 'error' : low || offLate || offMissing ? 'warning' : 'ok',
      problem: failing
        ? t('system.jobFailing', { error: job.lastError ?? '' })
        : stale
          ? t('backups.stale')
          : offFailing
            ? t('backups.offsite.failing', { error: o!.lastError ?? '' })
            : low
              ? t('backups.lowDisk')
              : offLate
                ? t('backups.offsite.late')
                : offMissing
                  ? t('backups.offsite.notSetUp')
                  : undefined,
      lines: [
        b.lastAt ? t('system.backupLast', { at: when(b.lastAt) }) : t('system.backupNone'),
        ...(o?.configured && o.lastOkAt ? [t('backups.offsite.lastOk', { at: when(o.lastOkAt) })] : []),
        ...(b.diskFree != null && b.diskTotal != null ? [t('backups.diskFree', { free: size(b.diskFree), total: size(b.diskTotal) })] : []),
        ...(isAdmin ? [<Link key="l" to="/admin/backups" className="font-medium text-brand-700 underline underline-offset-4">{t('admin.nav.backups')}</Link>] : []),
      ],
    })
  }

  // Messages
  const channelRow = (key: 'line' | 'email', title: string, c: ChannelStats, extra: ReactNode[] = []): Row => {
    if (!c.configured) return { key, title, level: 'off', lines: [t('system.notSetUp'), ...extra] }
    const waiting = c.oldestPendingAt && now - ms(c.oldestPendingAt) > 5 * 60_000
    const level: Level = c.failed24h > 0 || waiting ? 'warning' : 'ok'
    return {
      key,
      title,
      level,
      problem: level === 'warning' ? (c.lastError ? t('system.messagesFailed', { error: c.lastError }) : t('system.messagesWaiting')) : undefined,
      lines: [
        t('system.messages24h', { sent: c.sent24h, failed: c.failed24h }),
        ...(c.pending ? [c.oldestPendingAt ? t('system.messagesPendingSince', { n: c.pending, ago: ago(c.oldestPendingAt) }) : t('system.messagesPending', { n: c.pending })] : []),
        ...extra,
      ],
    }
  }
  rows.push(channelRow('line', t('system.line'), d.line, [d.line.login ? t('system.lineLogin') : t('system.lineLoginOff')]))
  rows.push(channelRow('email', t('system.email'), d.email))

  // Payments
  {
    const p = d.payments
    const hook = beat('webhook.stripe')
    const lines: ReactNode[] = []
    let level: Level = 'ok'
    let problem: string | undefined
    if (!p.configured) {
      level = d.env === 'prod' ? 'error' : 'off'
      lines.push(d.env === 'prod' ? t('system.paymentsOffProd') : t('system.paymentsOffTest'))
    } else {
      lines.push(p.mode === 'live' ? t('system.paymentsLive') : t('system.paymentsTest'))
      if (d.env === 'prod' && p.mode === 'test') {
        level = 'error'
        problem = t('system.paymentsTestOnProd')
      } else if (d.env !== 'prod' && p.mode === 'live') {
        level = 'warning'
        problem = t('system.paymentsLiveOnStaging')
      }
      if (!p.webhookSecret) {
        level = 'error'
        problem = t('system.webhookSecretMissing')
      }
      if (hook) {
        lines.push(t('system.webhookLast', { ago: ago(hook.lastAt) }))
        if (ms(hook.lastErrorAt) > ms(hook.lastOkAt)) {
          level = 'error'
          problem = t('system.webhookFailing', { error: hook.lastError ?? '' })
        }
      } else lines.push(t('system.webhookNever'))
      if (p.lastPaymentAt) lines.push(t('system.lastPayment', { at: when(p.lastPaymentAt) }))
    }
    rows.push({ key: 'payments', title: t('system.payments'), level, lines, problem })
  }

  const problems = rows.filter((r) => r.level === 'error' || r.level === 'warning')
  const overall = worst(rows.map((r) => r.level).filter((l) => l !== 'off'))

  return (
    <div className="flex flex-col gap-5">
      <PageTitle sub={t('system.sub', { env: d.env, at: new Date(dataUpdatedAt).toLocaleTimeString(f.tag, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) })}>{t('admin.nav.system')}</PageTitle>

      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 p-4 ${overall === 'error' ? 'border-red-300 bg-red-50' : overall === 'warning' ? 'border-amber-300 bg-amber-50' : 'border-green-300 bg-green-50'}`}
        role="status"
      >
        <p className="flex items-center gap-2 text-lg font-bold">
          <Level level={overall} iconOnly />
          {problems.length === 1 ? t('system.problem1') : problems.length ? t('system.problems', { n: problems.length }) : t('system.allOk')}
        </p>
        <Button variant="secondary" className="min-h-11 px-3 py-1.5" onClick={() => refetch()} loading={isFetching}>
          <RefreshCw className="size-4" aria-hidden /> {t('system.refresh')}
        </Button>
      </div>

      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.key} className="rounded-2xl border-2 border-line bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h2 className="text-lg font-bold">{r.title}</h2>
              <Level level={r.level} />
            </div>
            {r.problem && <p className={`mt-2 font-medium [overflow-wrap:anywhere] ${LEVEL[r.level].cls}`}>{r.problem}</p>}
            {r.lines.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1 text-gray-800 [overflow-wrap:anywhere]">
                {r.lines.map((l, i) => <li key={i}>{l}</li>)}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <p className="text-sm text-gray-700">{t('system.monitorNote')}</p>
    </div>
  )
}

/** Status: icon + word, never colour alone. */
function Level({ level, small, iconOnly }: { level: Level; small?: boolean; iconOnly?: boolean }) {
  const { t } = useI18n()
  const { icon: Icon, cls, label } = LEVEL[level]
  if (iconOnly) return <Icon className={`size-6 shrink-0 ${cls}`} aria-hidden />
  return (
    <span className={`inline-flex items-center gap-1 font-semibold ${cls} ${small ? 'text-sm' : ''}`}>
      <Icon className={small ? 'size-4' : 'size-5'} aria-hidden /> {t(label)}
    </span>
  )
}
