import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { BackupDto, BackupKind, BackupNowResult, BackupsDto, OffsiteSyncResult, RestoreResult, TextKey } from '@pnpb/shared'
import { Link } from 'react-router'
import { ApiErr, API_URL, api } from '../../lib/api.ts'
import { errorKey } from '../../lib/errors.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { queryClient } from '../../lib/queries.ts'
import { Alert, Badge, Button, Card, Field, PageTitle } from '../../components/ui.tsx'
import { Sheet } from '../../components/Sheet.tsx'
import { useStepUp } from '../../components/StepUp.tsx'
import { CloudCheck, CloudUpload, Download, HardDrive, HardDriveDownload, History, Plus } from 'lucide-react'

const KIND: Record<BackupKind, { label: TextKey; tone: 'gray' | 'blue' | 'amber' }> = {
  scheduled: { label: 'backups.kind.scheduled', tone: 'gray' },
  manual: { label: 'backups.kind.manual', tone: 'blue' },
  'pre-deploy': { label: 'backups.kind.pre-deploy', tone: 'gray' },
  'pre-restore': { label: 'backups.kind.pre-restore', tone: 'amber' },
}
const DAY = 86_400_000
const SHOW = 15

/** 1.2 MB, 340 KB … */
function size(n: number, tag: string) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000
    i++
  }
  return `${n.toLocaleString(tag, { maximumFractionDigits: n < 10 && i > 0 ? 1 : 0 })} ${units[i]}`
}

/** Admin: Staff area → Backups (SPEC §14 Backups). */
export function Backups() {
  const { t } = useI18n()
  const f = useFormat()
  const stepUp = useStepUp()
  const { data: d, error, refetch } = useQuery({ queryKey: ['admin', 'backups'], queryFn: () => api<BackupsDto>('/api/admin/backups') })
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [restoring, setRestoring] = useState<BackupDto | null>(null)
  const [all, setAll] = useState(false)

  if (error) return <Alert kind="error">{t(errorKey(error))}</Alert>
  if (!d) return <p>{t('common.loading')}</p>

  const lastAge = d.lastScheduledAt ? Date.now() - Date.parse(d.lastScheduledAt) : null
  const stale = lastAge == null || lastAge > DAY + 2 * 3_600_000
  const lowDisk = d.diskFree != null && d.diskTotal != null && (d.diskFree < 2e9 || d.diskFree / d.diskTotal < 0.1)
  const shown = all ? d.backups : d.backups.slice(0, SHOW)
  const o = d.offsite
  const offFailing = o.configured && !!o.lastErrorAt && (!o.lastOkAt || o.lastErrorAt > o.lastOkAt)

  async function act(key: string, fn: () => Promise<string>) {
    setBusy(key)
    setMsg(null)
    try {
      setMsg({ kind: 'success', text: await fn() })
      await refetch()
    } catch (err) {
      setMsg({ kind: 'error', text: err instanceof ApiErr && err.code === 'BACKUP_FAILED' && err.message ? `${t(errorKey(err))} ${err.message}` : t(errorKey(err)) })
      await refetch()
    } finally {
      setBusy(null)
    }
  }
  const copyNow = () =>
    act('sync', async () => {
      const r = await api<OffsiteSyncResult>('/api/admin/backups/offsite/sync', { method: 'POST' })
      return r.copied.length ? t('backups.offsite.copied', { n: r.copied.length }) : t('backups.offsite.upToDate')
    })
  const fetchHere = (b: BackupDto) =>
    act(b.name, async () => {
      await api(`/api/admin/backups/${encodeURIComponent(b.name)}/fetch`, { method: 'POST' })
      return t('backups.offsite.fetched', { at: f.dateTime(b.at) })
    })

  async function backupNow() {
    setBusy('new')
    setMsg(null)
    try {
      const r = await api<BackupNowResult>('/api/admin/backups', { method: 'POST' })
      if (r.offsite === 'failed') setMsg({ kind: 'error', text: t('backups.madeOffsiteFailed', { error: r.offsiteError ?? '' }) })
      else setMsg({ kind: 'success', text: r.offsite === 'copied' ? t('backups.madeOffsite') : t('backups.made') })
      await refetch()
    } catch (err) {
      setMsg({ kind: 'error', text: t(errorKey(err)) })
    } finally {
      setBusy(null)
    }
  }

  async function download(b: BackupDto) {
    setBusy(b.name)
    setMsg(null)
    try {
      const blob = await stepUp(async () => {
        const res = await fetch(`${API_URL}/api/admin/backups/${encodeURIComponent(b.name)}/download`, { credentials: 'include' })
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null
          throw new ApiErr(res.status, (body?.error?.code ?? 'INTERNAL') as never)
        }
        return res.blob()
      })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = b.name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
    } catch (err) {
      if (!(err instanceof ApiErr && err.code === 'REAUTH_REQUIRED')) setMsg({ kind: 'error', text: t(errorKey(err)) })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageTitle sub={t('backups.sub', { env: d.env })}>{t('admin.nav.backups')}</PageTitle>

      {/* full width, not inside the card: readable at 200 % text on a phone */}
      {stale && <Alert kind="warning">{t('backups.stale')}</Alert>}
      {lowDisk && <Alert kind="warning">{t('backups.lowDisk')}</Alert>}
      {o.error ? (
        <Alert kind="error">{t('backups.offsite.unreachable', { error: o.error })}</Alert>
      ) : (
        offFailing && <Alert kind="error">{t('backups.offsite.failing', { error: o.lastError ?? '' })}</Alert>
      )}

      <Card>
        <dl className="flex flex-col gap-3">
          <div>
            <dt className="text-sm text-gray-800">{t('backups.last')}</dt>
            <dd className="text-lg font-semibold">{d.lastScheduledAt ? f.dateTime(d.lastScheduledAt) : t('backups.never')}</dd>
          </div>
          <div>
            <dt className="text-sm text-gray-800">{t('backups.next')}</dt>
            <dd>{f.dateTime(d.nextScheduledAt)}</dd>
          </div>
          {d.diskFree != null && d.diskTotal != null && (
            <div>
              <dt className="text-sm text-gray-800">{t('backups.disk')}</dt>
              <dd className="flex items-center gap-2"><HardDrive className="size-4 shrink-0" aria-hidden />{t('backups.diskFree', { free: size(d.diskFree, f.tag), total: size(d.diskTotal, f.tag) })}</dd>
            </div>
          )}
          <div>
            <dt className="text-sm text-gray-800">{t('backups.offsite.title')}</dt>
            <dd>
              {!o.configured ? (
                <>
                  {t('system.notSetUp')} ·{' '}
                  <Link to="/admin/integrations" className="font-medium text-brand-700 underline underline-offset-4">{t('backups.offsite.setUp')}</Link>
                </>
              ) : o.lastOkAt ? (
                t('backups.offsite.lastOk', { at: f.dateTime(o.lastOkAt) })
              ) : (
                t('backups.offsite.never')
              )}
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-sm text-gray-800">{t('backups.keep', { daily: d.keepDaily, weekly: d.keepWeekly })}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={backupNow} loading={busy === 'new'} disabled={!!busy || !!d.running}>
            <Plus className="size-5" aria-hidden /> {t('backups.now')}
          </Button>
          {o.configured && (
            <Button variant="secondary" onClick={copyNow} loading={busy === 'sync'} disabled={!!busy || !!d.running}>
              <CloudUpload className="size-5" aria-hidden /> {t('backups.offsite.copyNow')}
            </Button>
          )}
        </div>
      </Card>

      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      <section aria-labelledby="backup-list">
        <h2 id="backup-list" className="mb-1 text-xl font-bold">{t('backups.list', { n: d.backups.length })}</h2>
        <p className="mb-3 text-gray-800">{o.configured ? t('backups.offsite.on', { bucket: o.bucket ?? '' }) : t('backups.offsite')}</p>
        {d.backups.length === 0 ? (
          <p className="text-gray-700">{t('backups.none')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {shown.map((b) => (
              <li key={b.name} className="rounded-2xl border-2 border-line bg-white p-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-semibold">{f.dateTime(b.at)}</span>
                  <Badge tone={KIND[b.kind].tone}>{t(KIND[b.kind].label)}</Badge>
                  <span className="text-sm text-gray-700 tabular-nums">{size(b.size, f.tag)}</span>
                  {!b.local ? (
                    <Badge tone="amber">{t('backups.offsite.only')}</Badge>
                  ) : b.offsite ? (
                    <Badge tone="green"><CloudCheck className="size-4" aria-hidden /> {t('backups.offsite.badge')}</Badge>
                  ) : (
                    b.offsite === false && <Badge>{t('backups.offsite.notYet')}</Badge>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {!b.local ? (
                    <Button variant="secondary" className="min-h-11 px-3 py-1.5" onClick={() => fetchHere(b)} loading={busy === b.name} disabled={!!busy || !!d.running} aria-label={`${t('backups.offsite.fetch')} · ${f.dateTime(b.at)}`}>
                      <HardDriveDownload className="size-4" aria-hidden /> {t('backups.offsite.fetch')}
                    </Button>
                  ) : (<>
                  <Button variant="secondary" className="min-h-11 px-3 py-1.5" onClick={() => download(b)} loading={busy === b.name} disabled={!!busy} aria-label={`${t('backups.download')} · ${f.dateTime(b.at)}`}>
                    <Download className="size-4" aria-hidden /> {t('backups.download')}
                  </Button>
                  <Button variant="danger" className="min-h-11 px-3 py-1.5" onClick={() => setRestoring(b)} disabled={!!busy} aria-label={`${t('backups.restore')} · ${f.dateTime(b.at)}`}>
                    <History className="size-4" aria-hidden /> {t('backups.restore')}
                  </Button>
                  </>)}
                </div>
              </li>
            ))}
          </ul>
        )}
        {d.backups.length > SHOW && (
          <button type="button" className="mt-3 font-medium text-brand-700 underline underline-offset-4" onClick={() => setAll(!all)}>
            {all ? t('backups.showFewer') : t('backups.showAll', { n: d.backups.length })}
          </button>
        )}
      </section>

      {restoring && <RestoreSheet b={restoring} env={d.env} onClose={() => setRestoring(null)} />}
    </div>
  )
}

function RestoreSheet({ b, env, onClose }: { b: BackupDto; env: string; onClose: () => void }) {
  const { t } = useI18n()
  const f = useFormat()
  const stepUp = useStepUp()
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<RestoreResult | null>(null)
  const ok = confirm.trim().toLowerCase() === env

  async function submit() {
    setLoading(true)
    setError(null)
    try {
      setDone(await stepUp(() => api<RestoreResult>(`/api/admin/backups/${encodeURIComponent(b.name)}/restore`, { method: 'POST', json: { confirm } })))
    } catch (err) {
      if (err instanceof ApiErr && err.code === 'REAUTH_REQUIRED') return
      setError(err instanceof ApiErr && err.code === 'RESTORE_FAILED' && err.message ? `${t(errorKey(err))}\n\n${err.message}` : t(errorKey(err)))
    } finally {
      setLoading(false)
    }
  }

  if (done) {
    return (
      <Sheet title={t('backups.restored')} onClose={() => window.location.reload()}>
        <Alert kind="success">{t('backups.restoredBody', { at: f.dateTime(b.at) })}</Alert>
        <p className="text-gray-800">{t('backups.restoredUndo')}</p>
        <Button
          onClick={() => {
            queryClient.clear()
            window.location.reload()
          }}
        >
          {t('backups.reload')}
        </Button>
      </Sheet>
    )
  }

  return (
    <Sheet title={t('backups.restoreTitle', { at: f.dateTime(b.at) })} onClose={onClose}>
      <Alert kind="warning">{t('backups.restoreWarn', { at: f.dateTime(b.at) })}</Alert>
      <ul className="list-disc pl-5 text-gray-800">
        <li>{t('backups.restoreSafety')}</li>
        <li>{t('backups.restoreDowntime')}</li>
        <li>{t('backups.restoreLogin')}</li>
      </ul>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (ok) void submit()
        }}
      >
        <Field label={t('backups.typeEnv', { env })} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} required />
        {error && <div className="whitespace-pre-line"><Alert kind="error">{error}</Alert></div>}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose} disabled={loading}>{t('common.cancel')}</Button>
          <Button type="submit" variant="destroy" className="flex-1" disabled={!ok} loading={loading}>{t('backups.restoreGo')}</Button>
        </div>
      </form>
    </Sheet>
  )
}
