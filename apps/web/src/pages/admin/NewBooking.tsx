import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import {
  STAFF_BOOK_DAYS_AHEAD,
  STAFF_BOOKING_PAYMENTS,
  addDays,
  bkkToday,
  localized,
  type AdminUserRow,
  type Cell,
  type StaffBookingPayment,
  type StaffDay,
  type TextKey,
} from '@pnpb/shared'
import { api } from '../../lib/api.ts'
import { errorKey } from '../../lib/errors.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { queryClient } from '../../lib/queries.ts'
import { Alert, Button, Card, Field, PageTitle, cx } from '../../components/ui.tsx'
import { BackLink } from '../../components/BackLink.tsx'
import { Check, ChevronLeft, ChevronRight } from 'lucide-react'

type Pick = { courtId: number; date: string; minute: number; price: number; label: string }
const key = (p: { courtId: number; date: string; minute: number }) => `${p.courtId}|${p.date}|${p.minute}`
const PAY_LABEL: Record<StaffBookingPayment, TextKey> = { cash: 'pay.method.cash', transfer: 'pay.method.transfer', later: 'staffBook.payLater' }

/** Office: book for a member who called or sent a LINE message (SPEC §12 Admin → Bookings). */
export function NewBooking() {
  const { t, locale } = useI18n()
  const f = useFormat()
  const [params, setParams] = useSearchParams()
  const today = bkkToday()
  const userId = params.get('user')
  const date = params.get('date') ?? today
  const last = addDays(today, STAFF_BOOK_DAYS_AHEAD)
  const [picked, setPicked] = useState<Map<string, Pick>>(new Map())
  const [payment, setPayment] = useState<StaffBookingPayment | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ id: string; code: string; total: number } | null>(null)

  const member = useQuery({
    queryKey: ['admin', 'user', userId],
    queryFn: () => api<{ user: AdminUserRow }>(`/api/admin/users/${userId}`),
    enabled: !!userId,
  })
  const day = useQuery({
    queryKey: ['admin', 'day', date],
    queryFn: () => api<StaffDay>(`/api/admin/schedule/day?date=${date}`),
    enabled: !!userId && !done,
  })
  const set = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params)
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v); else p.delete(k)
    setParams(p, { replace: true })
  }
  const courtName = (id: number) => localized(day.data?.courts.find((c) => c.id === id)?.name, locale)
  const free = (c: Cell) => c.state === 'free' && c.price != null
  const toggle = (c: Cell, minute: number) => {
    const p = { courtId: c.courtId, date, minute }
    const next = new Map(picked)
    if (next.has(key(p))) next.delete(key(p))
    else next.set(key(p), { ...p, price: c.price!, label: `${f.date(date)} · ${f.range(minute, minute + 60)} · ${courtName(c.courtId)}` })
    setPicked(next)
  }
  const list = [...picked.values()].sort((a, b) => a.date.localeCompare(b.date) || a.minute - b.minute || a.courtId - b.courtId)
  const total = list.reduce((n, p) => n + p.price, 0)

  async function submit() {
    if (!userId || !payment || !list.length) return
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ id: string; code: string; total: number }>('/api/admin/schedule/bookings', {
        method: 'POST',
        json: { userId, payment, note: note.trim() || undefined, slots: list.map(({ courtId, date, minute }) => ({ courtId, date, minute })) },
      })
      setDone(r)
      setPicked(new Map())
      setPayment(null)
      setNote('')
      await queryClient.invalidateQueries({ queryKey: ['admin'] })
    } catch (err) {
      setError(t(errorKey(err)))
      await day.refetch()
    } finally {
      setBusy(false)
    }
  }

  if (!userId) return <PickMember onPick={(id) => set({ user: id })} />
  if (member.error) return <Alert kind="error">{t(errorKey(member.error))}</Alert>
  const u = member.data?.user
  if (!u) return <p>{t('common.loading')}</p>

  if (done) {
    return (
      <div className="flex flex-col gap-4">
        <PageTitle>{t('staffBook.title')}</PageTitle>
        <Alert kind="success">{t('staffBook.done', { code: done.code, name: u.name, amount: f.baht(done.total) })}</Alert>
        <div className="flex flex-wrap gap-2">
          <Link to={`/admin/bookings/${done.id}`} className="inline-flex min-h-12 items-center rounded-xl bg-brand-700 px-5 font-semibold text-white">{t('admin.bookings.open')}</Link>
          <Button variant="secondary" onClick={() => setDone(null)}>{t('staffBook.another', { name: u.name })}</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <BackLink to={`/admin/users/${u.id}`}>{u.name}</BackLink>
      <PageTitle sub={t('staffBook.sub')}>{t('staffBook.for', { name: u.name })}</PageTitle>
      <Card>
        <p className="font-semibold">{u.name} <span className="ml-1 font-mono text-sm font-normal text-gray-700">{u.shortId}</span></p>
        <p className="text-gray-800">{[u.phone, u.email && !u.email.endsWith('.invalid') ? u.email : null].filter(Boolean).join(' · ') || '—'}</p>
        {u.status !== 'active' && <div className="mt-2"><Alert kind="error">{t('staffBook.inactive')}</Alert></div>}
        <button type="button" className="mt-2 font-medium text-brand-700 underline underline-offset-4" onClick={() => { setPicked(new Map()); set({ user: null }) }}>{t('staffBook.otherMember')}</button>
      </Card>

      <section aria-labelledby="pick-hours" className="flex flex-col gap-3">
        <h2 id="pick-hours" className="text-xl font-bold">{t('staffBook.hours')}</h2>
        <div className="flex flex-wrap items-end gap-2">
          <Button variant="secondary" className="min-h-12 px-3" disabled={date <= today} onClick={() => set({ date: addDays(date, -1) })} aria-label={t('staff.prevDay')}><ChevronLeft className="size-5" aria-hidden /></Button>
          <div className="min-w-40 flex-1">
            <Field label={t('common.date')} type="date" value={date} min={today} max={last} onChange={(e) => e.target.value && set({ date: e.target.value })} />
          </div>
          <Button variant="secondary" className="min-h-12 px-3" disabled={date >= last} onClick={() => set({ date: addDays(date, 1) })} aria-label={t('staff.nextDay')}><ChevronRight className="size-5" aria-hidden /></Button>
        </div>
        <p className="font-semibold">{f.date(date, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        {day.error ? (
          <Alert kind="error">{t(errorKey(day.error))}</Alert>
        ) : !day.data ? (
          <p>{t('common.loading')}</p>
        ) : !day.data.open ? (
          <p className="text-gray-700">{t('common.closed')}</p>
        ) : (
          // One row per hour; the courts wrap, so nothing is hidden at large text sizes.
          <ul className="flex flex-col gap-2">
            {day.data.slots.map((row) => (
              <li key={row.minute} className="border-b border-line pb-2">
                <span className="mb-1 block font-semibold tabular-nums">{f.time(row.minute)}</span>
                <div className="flex flex-wrap gap-2">
                {row.cells.map((c) => {
                  const on = picked.has(key({ courtId: c.courtId, date, minute: row.minute }))
                  const label = `${courtName(c.courtId)} ${f.range(row.minute, row.minute + 60)}`
                  return free(c) ? (
                    <button
                      key={c.courtId}
                      type="button"
                      aria-pressed={on}
                      aria-label={`${label} · ${f.baht(c.price!)}`}
                      onClick={() => toggle(c, row.minute)}
                      className={cx('inline-flex min-h-11 items-center gap-1 rounded-lg border-2 px-3 text-sm font-semibold tabular-nums', on ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-200 bg-white text-brand-900 hover:border-brand-400')}
                    >
                      {on && <Check className="size-4 shrink-0" aria-hidden />}
                      {courtName(c.courtId)} · {c.price!.toLocaleString(f.tag)}
                    </button>
                  ) : (
                    <span key={c.courtId} className="inline-flex min-h-11 items-center rounded-lg bg-gray-100 px-3 text-sm text-gray-600">
                      {courtName(c.courtId)} · {c.state === 'booked' ? t('staffBook.taken') : '—'}
                    </span>
                  )
                })}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {list.length > 0 && (
        <Card title={t('staffBook.summary', { n: list.length })}>
          <ul className="flex flex-col gap-1">
            {list.map((p) => (
              <li key={key(p)} className="flex flex-wrap justify-between gap-x-3">
                <span>{p.label}</span>
                <span className="tabular-nums">{f.baht(p.price)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 flex justify-between gap-3 border-t-2 border-line pt-2 text-lg font-bold"><span>{t('booking.total')}</span><span className="tabular-nums">{f.baht(total)}</span></p>

          <fieldset className="mt-4">
            <legend className="mb-2 font-semibold">{t('staffBook.payment')}</legend>
            <div className="flex flex-col gap-2">
              {STAFF_BOOKING_PAYMENTS.map((m) => (
                <label key={m} className={cx('flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-2 px-3 py-2', payment === m ? 'border-brand-700 bg-brand-50' : 'border-line')}>
                  <input type="radio" name="payment" value={m} checked={payment === m} onChange={() => setPayment(m)} className="size-5 accent-brand-700" />
                  <span>
                    <span className="block font-medium">{m === 'later' ? t(PAY_LABEL[m]) : t('staffBook.paidNow', { method: t(PAY_LABEL[m]) })}</span>
                    {m === 'later' && <span className="block text-sm text-gray-700">{t('staffBook.payLaterHint')}</span>}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mt-3">
            <Field label={t('common.note')} hint={t('staffBook.noteHint')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
          </div>
          {error && <div className="mt-3"><Alert kind="error">{error}</Alert></div>}
          <Button className="mt-4" full variant="accent" loading={busy} disabled={!payment || u.status !== 'active'} onClick={() => void submit()}>
            {t('staffBook.confirm', { name: u.name, amount: f.baht(total) })}
          </Button>
        </Card>
      )}
    </div>
  )
}

function PickMember({ onPick }: { onPick: (id: string) => void }) {
  const { t } = useI18n()
  const [q, setQ] = useState('')
  const search = q.trim()
  const { data, isFetching } = useQuery({
    queryKey: ['admin', 'users', 'pick', search],
    queryFn: () => api<{ total: number; users: AdminUserRow[] }>(`/api/admin/users?q=${encodeURIComponent(search)}&role=customer`),
    enabled: search.length >= 2,
    placeholderData: (prev) => prev,
  })
  return (
    <div className="flex flex-col gap-4">
      <BackLink to="/admin/bookings">{t('admin.nav.bookings')}</BackLink>
      <PageTitle sub={t('staffBook.sub')}>{t('staffBook.title')}</PageTitle>
      <Field label={t('staffBook.findMember')} hint={t('staffBook.findHint')} type="search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      {search.length >= 2 && data && (
        data.users.length ? (
          <ul className="flex flex-col gap-2" aria-busy={isFetching}>
            {data.users.filter((u) => u.status === 'active').map((u) => (
              <li key={u.id}>
                <button type="button" onClick={() => onPick(u.id)} className="w-full rounded-2xl border-2 border-line bg-white p-3 text-left hover:border-brand-400">
                  <span className="font-semibold">{u.name}</span> <span className="ml-1 font-mono text-sm text-gray-700">{u.shortId}</span>
                  <span className="block text-gray-800">{u.phone ?? '—'}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-gray-700">{t('staffBook.noMember')}</p>
        )
      )}
    </div>
  )
}
