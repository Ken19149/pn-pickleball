import { useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { localized, type BookingRules, type CourtDto, type Localized } from '@pnpb/shared'
import { api } from '../../lib/api.ts'
import { errorKey } from '../../lib/errors.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { queryClient, useMe } from '../../lib/queries.ts'
import { Alert, Badge, Button, Card, Field, PageTitle, Select } from '../../components/ui.tsx'
import { Loading } from '../Book.tsx'
import { LocalizedFields, TimeSelect } from './shared.tsx'

type Weekly = { weekday: number; openMinute: number | null; closeMinute: number | null }
type Override = { date: string; closed: boolean; openMinute: number | null; closeMinute: number | null; note: string | null }
type Block = { id: string; courtId: number | null; date: string; startMinute: number; endMinute: number; reason: string }
type ScheduleData = { today: string; courts: CourtDto[]; weekly: Weekly[]; overrides: Override[]; blocks: Block[]; rules: BookingRules }

const KEY = ['admin', 'schedule']
const refresh = () =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: KEY }),
    queryClient.invalidateQueries({ queryKey: ['availability'] }),
    queryClient.invalidateQueries({ queryKey: ['booking-info'] }),
    queryClient.invalidateQueries({ queryKey: ['admin', 'day'] }),
  ])

/** Small helper: run a request, show "Saved" or the error under the form. */
function useSave() {
  const { t } = useI18n()
  const [msg, setMsg] = useState<{ kind: 'success' | 'error' | 'warning'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
      await refresh()
      setMsg({ kind: 'success', text: ok ?? t('common.saved') })
      return true
    } catch (err) {
      setMsg({ kind: 'error', text: t(errorKey(err)) })
      return false
    } finally {
      setBusy(false)
    }
  }
  return { msg, setMsg, busy, run, Msg: () => (msg ? <Alert kind={msg.kind}>{msg.text}</Alert> : null) }
}

export function Schedule() {
  const { t } = useI18n()
  const { data: me } = useMe()
  const { data, isLoading, error } = useQuery({ queryKey: KEY, queryFn: () => api<ScheduleData>('/api/admin/schedule') })
  if (isLoading) return <Loading />
  if (error || !data || !me) return <Alert kind="error">{t(errorKey(error))}</Alert>
  const manage = me.permissions.includes('schedule.manage')
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <PageTitle>{t('admin.nav.schedule')}</PageTitle>
      {manage && <WeeklyHours data={data} />}
      {manage && <Overrides data={data} />}
      <Blocks data={data} todayOnly={!manage} />
      {manage && (
        <>
          <Courts data={data} />
          <Rules data={data} />
        </>
      )}
    </div>
  )
}

function Courts({ data }: { data: ScheduleData }) {
  const { t, locale } = useI18n()
  const s = useSave()
  const [editing, setEditing] = useState<number | 'new' | null>(null)
  const [name, setName] = useState<Localized>({ th: '' })
  const start = (c?: CourtDto) => {
    setEditing(c ? c.id : 'new')
    setName(c ? { ...c.name } : { th: `คอร์ต ${data.courts.length + 1}`, en: `Court ${data.courts.length + 1}`, zh: `${data.courts.length + 1}号场` })
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const ok = await s.run(() =>
      editing === 'new' ? api('/api/admin/schedule/courts', { method: 'POST', json: { name } }) : api(`/api/admin/schedule/courts/${editing}`, { method: 'PATCH', json: { name } }),
    )
    if (ok) setEditing(null)
  }
  return (
    <Card title={t('admin.courts.title')}>
      <p className="mb-3 text-gray-700">{t('admin.courts.hint')}</p>
      <ul className="flex flex-col gap-2">
        {data.courts.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-line p-2 sm:p-3">
            <span className="flex items-center gap-2">
              <span className="font-semibold whitespace-nowrap">{localized(c.name, locale)}</span>
              {c.active ? <Badge tone="green">{t('common.active')}</Badge> : <Badge>{t('common.inactive')}</Badge>}
            </span>
            <span className="flex flex-wrap gap-2">
              <Button variant="secondary" className="px-3!" onClick={() => start(c)}>{t('common.edit')}</Button>
              <Button variant="secondary" className="px-3!" onClick={() => void s.run(() => api(`/api/admin/schedule/courts/${c.id}`, { method: 'PATCH', json: { active: !c.active } }))}>
                {c.active ? t('admin.courts.deactivate') : t('admin.courts.activate')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {editing != null ? (
        <form onSubmit={submit} className="mt-4 flex flex-col gap-3 rounded-xl bg-brand-50 p-3">
          <LocalizedFields value={name} onChange={setName} labelKey="admin.courts.name" />
          <div className="flex gap-2">
            <Button type="submit" loading={s.busy}>{t('common.save')}</Button>
            <Button type="button" variant="secondary" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
          </div>
        </form>
      ) : (
        <Button variant="secondary" className="mt-3" onClick={() => start()}>+ {t('admin.courts.add')}</Button>
      )}
      <div className="mt-3"><s.Msg /></div>
    </Card>
  )
}

function WeeklyHours({ data }: { data: ScheduleData }) {
  const { t } = useI18n()
  const f = useFormat()
  const s = useSave()
  const [days, setDays] = useState(data.weekly)
  useEffect(() => setDays(data.weekly), [data.weekly])
  const set = (d: number, patch: Partial<Weekly>) => setDays((all) => all.map((x) => (x.weekday === d ? { ...x, ...patch } : x)))
  return (
    <Card title={t('admin.hours.title')}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void s.run(() => api('/api/admin/schedule/weekly', { method: 'PUT', json: { days } }))
        }}
        className="flex flex-col gap-2"
      >
        {[1, 2, 3, 4, 5, 6, 0].map((d) => {
          const w = days.find((x) => x.weekday === d)!
          const closed = w.openMinute == null
          return (
            <div key={d} className="grid grid-cols-2 items-end gap-2 border-b-2 border-line pb-2 sm:grid-cols-[8rem_1fr_1fr_auto]">
              <span className="col-span-2 font-semibold sm:col-span-1 sm:self-center">{f.weekday(d, 'long')}</span>
              {closed ? (
                <span className="col-span-2 self-center text-gray-700 sm:col-span-2">{t('common.closed')}</span>
              ) : (
                <>
                  <TimeSelect label={t('admin.hours.open')} value={w.openMinute} onChange={(v) => set(d, { openMinute: v })} />
                  <TimeSelect label={t('admin.hours.close')} value={w.closeMinute} onChange={(v) => set(d, { closeMinute: v })} />
                </>
              )}
              <Button
                type="button"
                variant="secondary"
                className="col-span-2 sm:col-span-1"
                onClick={() => set(d, closed ? { openMinute: 420, closeMinute: 1320 } : { openMinute: null, closeMinute: null })}
              >
                {closed ? t('admin.hours.open') : t('admin.overrides.closedAllDay')}
              </Button>
            </div>
          )
        })}
        <Button type="submit" loading={s.busy} className="self-start">{t('common.save')}</Button>
        <s.Msg />
      </form>
    </Card>
  )
}

function Overrides({ data }: { data: ScheduleData }) {
  const { t } = useI18n()
  const f = useFormat()
  const s = useSave()
  const [form, setForm] = useState<Override>({ date: data.today, closed: true, openMinute: 420, closeMinute: 1320, note: '' })
  return (
    <Card title={t('admin.overrides.title')}>
      <p className="mb-3 text-gray-700">{t('admin.overrides.hint')}</p>
      {data.overrides.length > 0 && (
        <ul className="mb-4 flex flex-col gap-2">
          {data.overrides.map((o) => (
            <li key={o.date} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-line p-3">
              <span>
                <span className="font-semibold">{f.date(o.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span> ·{' '}
                {o.closed ? t('admin.overrides.closedAllDay') : f.range(o.openMinute!, o.closeMinute!)}
                {o.note && <span className="text-gray-700"> · {o.note}</span>}
              </span>
              <Button variant="danger" onClick={() => void s.run(() => api(`/api/admin/schedule/overrides/${o.date}`, { method: 'DELETE' }))}>{t('common.delete')}</Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-col gap-3 rounded-xl bg-brand-50 p-3"
        onSubmit={(e) => {
          e.preventDefault()
          void s.run(() => api(`/api/admin/schedule/overrides/${form.date}`, { method: 'PUT', json: { closed: form.closed, openMinute: form.closed ? null : form.openMinute, closeMinute: form.closed ? null : form.closeMinute, note: form.note || null } }))
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('common.date')} type="date" min={data.today} required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          <Select label={t('admin.overrides.title')} value={form.closed ? 'closed' : 'hours'} onChange={(e) => setForm({ ...form, closed: e.target.value === 'closed' })}>
            <option value="closed">{t('admin.overrides.closedAllDay')}</option>
            <option value="hours">{t('admin.overrides.specialHours')}</option>
          </Select>
          {!form.closed && (
            <>
              <TimeSelect label={t('admin.hours.open')} value={form.openMinute} onChange={(v) => setForm({ ...form, openMinute: v })} />
              <TimeSelect label={t('admin.hours.close')} value={form.closeMinute} onChange={(v) => setForm({ ...form, closeMinute: v })} />
            </>
          )}
        </div>
        <Field label={t('common.note')} value={form.note ?? ''} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        <Button type="submit" loading={s.busy} className="self-start">+ {t('common.add')}</Button>
      </form>
      <div className="mt-3"><s.Msg /></div>
    </Card>
  )
}

function Blocks({ data, todayOnly }: { data: ScheduleData; todayOnly: boolean }) {
  const { t, locale } = useI18n()
  const f = useFormat()
  const s = useSave()
  const [form, setForm] = useState({ courtId: '' as string, date: data.today, startMinute: 600, endMinute: 720, reason: '' })
  const courtName = (id: number | null) => (id == null ? t('common.allCourts') : localized(data.courts.find((c) => c.id === id)?.name, locale))
  return (
    <Card title={t('admin.blocks.title')}>
      <p className="mb-3 text-gray-700">{t('admin.blocks.hint')}</p>
      {todayOnly && <p className="mb-3"><Badge tone="amber">{t('admin.blocks.todayOnly')}</Badge></p>}
      {data.blocks.length > 0 && (
        <ul className="mb-4 flex flex-col gap-2">
          {data.blocks.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-line p-3">
              <span>
                <span className="font-semibold">{f.date(b.date)}</span> · {f.range(b.startMinute, b.endMinute)} · {courtName(b.courtId)}
                <span className="block text-gray-700">{b.reason}</span>
              </span>
              {(!todayOnly || b.date === data.today) && (
                <Button variant="danger" onClick={() => void s.run(() => api(`/api/admin/schedule/blocks/${b.id}`, { method: 'DELETE' }))}>{t('common.delete')}</Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-col gap-3 rounded-xl bg-brand-50 p-3"
        onSubmit={async (e) => {
          e.preventDefault()
          let affected: string[] = []
          const ok = await s.run(async () => {
            const res = await api<{ affectedBookings: string[] }>('/api/admin/schedule/blocks', {
              method: 'POST',
              json: { ...form, courtId: form.courtId ? Number(form.courtId) : null },
            })
            affected = res.affectedBookings
          })
          if (ok && affected.length) s.setMsg({ kind: 'warning', text: t('admin.blocks.affected', { codes: affected.join(', ') }) })
          if (ok) setForm((x) => ({ ...x, reason: '' }))
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select label={t('admin.courts.title')} value={form.courtId} onChange={(e) => setForm({ ...form, courtId: e.target.value })}>
            <option value="">{t('common.allCourts')}</option>
            {data.courts.filter((c) => c.active).map((c) => (
              <option key={c.id} value={c.id}>{localized(c.name, locale)}</option>
            ))}
          </Select>
          <Field label={t('common.date')} type="date" min={data.today} max={todayOnly ? data.today : undefined} required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          <TimeSelect label={t('common.from')} value={form.startMinute} onChange={(v) => setForm({ ...form, startMinute: v ?? 0 })} />
          <TimeSelect label={t('common.to')} value={form.endMinute} onChange={(v) => setForm({ ...form, endMinute: v ?? 0 })} />
        </div>
        <Field label={t('admin.blocks.reason')} required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        <Button type="submit" loading={s.busy} className="self-start">+ {t('admin.blocks.title')}</Button>
      </form>
      <div className="mt-3"><s.Msg /></div>
    </Card>
  )
}

function Rules({ data }: { data: ScheduleData }) {
  const { t } = useI18n()
  const s = useSave()
  const [r, setR] = useState(data.rules)
  const num = (k: Exclude<keyof BookingRules, 'ticketsEnabled'>, label: string) => (
    <Field label={label} type="number" inputMode="numeric" min={0} required value={r[k]} onChange={(e) => setR({ ...r, [k]: Number(e.target.value) })} />
  )
  return (
    <Card title={t('admin.rules.title')}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void s.run(() => api('/api/admin/schedule/rules', { method: 'PUT', json: r }))
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {num('daysAhead', t('admin.rules.daysAhead'))}
          {num('holdMinutes', t('admin.rules.holdMinutes'))}
          {num('maxHoursPerBooking', t('admin.rules.maxHours'))}
          {num('changeHoursBefore', t('admin.rules.changeHours'))}
          {num('maxChanges', t('admin.rules.maxChanges'))}
          {num('ticketHoursBefore', t('admin.rules.ticketHours'))}
          {num('ticketValidDays', t('admin.rules.ticketDays'))}
        </div>
        <label className="flex min-h-12 cursor-pointer items-center gap-3">
          <input type="checkbox" className="size-6 accent-brand-700" checked={r.ticketsEnabled} onChange={(e) => setR({ ...r, ticketsEnabled: e.target.checked })} />
          <span className="font-medium">{t('admin.rules.ticketsEnabled')}</span>
        </label>
        <Button type="submit" loading={s.busy} className="self-start">{t('common.save')}</Button>
        <s.Msg />
      </form>
    </Card>
  )
}
