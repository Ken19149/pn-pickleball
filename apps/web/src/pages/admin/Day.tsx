import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { addDays, bkkToday, fromInstant, localized, type Attendance, type Cell, type SlotSelection, type StaffDay, type StaffDayBooking, type WalkinMethod } from '@pnpb/shared'
import { api } from '../../lib/api.ts'
import { pickKey } from '../../lib/booking.ts'
import { errorKey } from '../../lib/errors.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { useMe } from '../../lib/queries.ts'
import { Alert, Badge, Button, Card, Field, PageTitle, cx } from '../../components/ui.tsx'
import { Loading, timeCol } from '../Book.tsx'
import { methodLabel } from '../Bookings.tsx'
import { Sheet } from '../../components/Sheet.tsx'
import { ViewSwitch } from './Week.tsx'
import { Banknote, Check, ChevronLeft, ChevronRight, Landmark, Phone, Undo2, UserCheck, UserX, X } from 'lucide-react'

/** Staff: one day, all courts. Tap a booking to check in, tap free hours (today) to record a walk-in. */
export function Day() {
  const { t, locale } = useI18n()
  const f = useFormat()
  const { data: me } = useMe()
  const [params, setParams] = useSearchParams()
  const today = bkkToday()
  const date = params.get('date') ?? today
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['admin', 'day', date],
    queryFn: () => api<StaffDay>(`/api/admin/schedule/day?date=${date}`),
    refetchInterval: 30_000,
  })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [openItem, setOpenItem] = useState<string | null>(null)
  const [recording, setRecording] = useState(false)
  const [done, setDone] = useState<string | null>(null)

  const go = (d: string) => {
    setSelected(new Set())
    setDone(null)
    setParams({ date: d }, { replace: true })
  }
  const nowMinute = fromInstant(new Date()).minute
  const at = (courtId: number, minute: number) => data?.bookings.find((b) => b.courtId === courtId && b.startMinute <= minute && minute < b.endMinute)
  /** Today, free, and not over yet: the hour that is running can still be sold at the counter. */
  const sellable = (cell: Cell, minute: number) =>
    date === today && !!me?.permissions.includes('booking.walkin') && cell.price != null && (cell.state === 'free' || (cell.state === 'past' && minute + 60 > nowMinute))
  // Anything taken by someone else since it was tapped drops out by itself.
  const picked = (data?.slots ?? []).flatMap((r) =>
    r.cells.filter((c) => sellable(c, r.minute) && selected.has(pickKey({ courtId: c.courtId, date, minute: r.minute }))).map((c) => ({ courtId: c.courtId, date, minute: r.minute, price: c.price! })),
  )
  // Today: hours that are over and had nobody on court are left out, so "now" is near the top.
  const rows = (data?.slots ?? []).filter((r) => date !== today || r.minute + 60 > nowMinute || r.cells.some((c) => at(c.courtId, r.minute)))
  const total = picked.reduce((n, p) => n + p.price, 0)
  const toggle = (s: SlotSelection) => {
    setDone(null)
    const next = new Set(picked.map(pickKey))
    if (!next.delete(pickKey(s))) next.add(pickKey(s))
    setSelected(next)
  }
  const opened = data?.bookings.find((b) => b.itemId === openItem)
  const courtName = (id: number) => localized(data?.courts.find((c) => c.id === id)?.name, locale)
  const name = (b: StaffDayBooking) => b.customer.name ?? t('staff.walkin')

  return (
    <div className={cx('flex flex-col gap-4', picked.length > 0 && 'pb-32')}>
      <PageTitle sub={f.date(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}>{t('admin.day.title')}</PageTitle>
      <ViewSwitch date={date} />
      <div className="flex flex-wrap items-end gap-2">
        <Button variant="secondary" onClick={() => go(addDays(date, -1))} aria-label={t('staff.prevDay')}><ChevronLeft className="size-5" aria-hidden /></Button>
        <Button variant="secondary" onClick={() => go(today)}>{t('book.today')}</Button>
        <Button variant="secondary" onClick={() => go(addDays(date, 1))} aria-label={t('staff.nextDay')}><ChevronRight className="size-5" aria-hidden /></Button>
        <div className="w-48">
          <Field label={t('common.date')} type="date" value={date} onChange={(e) => e.target.value && go(e.target.value)} />
        </div>
      </div>

      {done && <Alert kind="success">{done}</Alert>}
      {error && <Alert kind="error">{t(errorKey(error))}</Alert>}
      {isLoading || !data ? (
        <Loading />
      ) : !data.open ? (
        <Alert kind="warning">{t('book.closedDay')}</Alert>
      ) : (
        <section>
          {date === today && <p className="mb-1.5 text-sm text-gray-800">{t('staff.gridHint')}</p>}
          <div className="-mx-4 overflow-x-auto overscroll-x-contain">
            <table className="w-full table-fixed border-separate border-spacing-0" style={{ minWidth: `${5 + data.courts.length * 5.5}rem` }}>
              <colgroup>
                <col className="w-[4.25rem]" />
                {data.courts.map((c) => <col key={c.id} />)}
                <col className="w-3" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" className={cx(timeCol, 'pb-1 align-bottom text-sm font-semibold text-gray-700')}>{t('book.time')}</th>
                  {data.courts.map((c) => (
                    <th key={c.id} scope="col" className="p-[3px] pb-1">
                      <div className="rounded-xl bg-brand-900 px-1 py-2 text-center font-display text-sm font-semibold leading-tight text-white sm:text-base">{localized(c.name, locale)}</div>
                    </th>
                  ))}
                  <td aria-hidden />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const running = date === today && row.minute <= nowMinute && nowMinute < row.minute + 60
                  return (
                    <tr key={row.minute}>
                      <th scope="row" className={cx(timeCol, 'font-display font-semibold', running ? 'text-brand-700' : 'text-brand-950')}>
                        {f.time(row.minute)}
                        {running && <span className="block text-xs font-bold">{t('staff.now')}</span>}
                      </th>
                      {row.cells.map((cell) => {
                        const slot = { courtId: cell.courtId, date, minute: row.minute }
                        const b = at(cell.courtId, row.minute)
                        return (
                          <td key={cell.courtId} className="p-[3px]">
                            <DayCell
                              cell={cell}
                              booking={b}
                              name={b && name(b)}
                              label={`${courtName(cell.courtId)} ${f.range(row.minute, row.minute + 60)}`}
                              selected={picked.some((p) => pickKey(p) === pickKey(slot))}
                              onClick={b ? () => setOpenItem(b.itemId) : sellable(cell, row.minute) ? () => toggle(slot) : undefined}
                            />
                          </td>
                        )
                      })}
                      <td aria-hidden />
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {data && data.counter.count > 0 && (
        <Card title={t('staff.counter')}>
          <dl className="flex flex-wrap gap-x-8 gap-y-2">
            {(['cash', 'transfer'] as const).map((m) => (
              <div key={m}>
                <dt className="text-sm text-gray-700">{methodLabel(t, m)}</dt>
                <dd className="font-display text-xl font-bold tabular-nums">{f.baht(data.counter[m])}</dd>
              </div>
            ))}
          </dl>
        </Card>
      )}

      {data && (
        <Card title={data.bookings.length ? t('admin.day.bookings', { n: data.bookings.length }) : t('admin.day.noBookings')}>
          <ul className="flex flex-col divide-y-2 divide-gray-100">
            {[...data.bookings].sort((a, b) => a.startMinute - b.startMinute || a.courtId - b.courtId).map((b) => (
              <li key={b.itemId}>
                <button onClick={() => setOpenItem(b.itemId)} className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg py-3 text-left hover:bg-brand-50">
                  <span>
                    <span className="font-semibold">{f.range(b.startMinute, b.endMinute)}</span> · {courtName(b.courtId)} · {name(b)}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-sm">{b.code}</span>
                    <StatusBadge b={b} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {picked.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-line bg-white px-4 py-2.5 shadow-[0_-8px_24px_rgb(163_191_247/0.45)] md:left-60">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="font-medium">{t('book.selected', { n: picked.length })}</span>
            <span className="font-display text-lg font-bold text-brand-950 sm:text-2xl">{t('book.total', { amount: f.baht(total) })}</span>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setSelected(new Set())} aria-label={t('book.clear')} title={t('book.clear')} className="shrink-0 px-3!"><X className="size-5" aria-hidden /></Button>
            <Button variant="accent" full onClick={() => setRecording(true)} className="font-display sm:text-lg">{t('staff.walkin.record')}</Button>
          </div>
        </div>
      )}

      {recording && picked.length > 0 && (
        <WalkinSheet
          slots={picked}
          total={total}
          courtName={courtName}
          onClose={() => setRecording(false)}
          onFailed={() => void refetch()}
          onDone={(code) => {
            setRecording(false)
            setSelected(new Set())
            setDone(t('staff.walkin.done', { code, amount: f.baht(total) }))
            window.scrollTo({ top: 0 })
            void refetch()
          }}
        />
      )}
      {opened && <BookingSheet b={opened} date={date} name={name(opened)} court={courtName(opened.courtId)} onClose={() => setOpenItem(null)} onChanged={() => refetch()} />}
    </div>
  )
}

function DayCell({ cell, booking: b, name, label, selected, onClick }: { cell: Cell; booking?: StaffDayBooking; name?: string; label: string; selected: boolean; onClick?: () => void }) {
  const { t } = useI18n()
  const f = useFormat()
  const base = 'flex h-14 w-full flex-col justify-center overflow-hidden rounded-xl border-2 px-1.5 text-sm leading-tight'
  if (b) {
    const tone =
      b.status === 'held' ? 'border-amber-300 bg-amber-50' : b.attendance === 'here' ? 'border-green-600 bg-green-50' : b.attendance === 'no_show' ? 'border-red-300 bg-red-50' : 'border-brand-300 bg-brand-100'
    const state = b.status === 'held' ? t('admin.day.held') : b.attendance ? t(`staff.${b.attendance}`) : null
    return (
      <button onClick={onClick} aria-label={`${label} ${name}${state ? ` (${state})` : ''}`} className={cx(base, 'text-left hover:brightness-95', tone)}>
        <span className="block w-full truncate font-semibold text-gray-900">{name}</span>
        <span className="block w-full truncate text-xs text-gray-800">{state ?? b.code}</span>
      </button>
    )
  }
  if (cell.state === 'blocked') return <div className={cx(base, 'stripes items-center border-gray-300 bg-gray-200 text-gray-700')}>{t('admin.day.blocked')}</div>
  if (!onClick) return <div className={cx(base, 'items-center border-gray-200 bg-gray-100 text-gray-600')}>{cell.state === 'free' ? t('admin.day.free') : '—'}</div>
  return (
    <button
      onClick={onClick}
      aria-pressed={selected}
      aria-label={`${label} ${t('admin.day.free')} ${f.baht(cell.price!)}`}
      className={cx(base, 'items-center', selected ? 'border-lime-600 bg-lime text-brand-950' : 'border-brand-300 bg-white text-brand-900 hover:bg-brand-50')}
    >
      {selected ? <Check className="size-4" strokeWidth={3.5} aria-hidden /> : <span>{t('admin.day.free')}</span>}
      <span className="font-display font-bold">{cell.price!.toLocaleString(f.tag)}</span>
    </button>
  )
}

function StatusBadge({ b }: { b: StaffDayBooking }) {
  const { t } = useI18n()
  if (b.status === 'held') return <Badge tone="amber">{t('admin.day.held')}</Badge>
  if (b.attendance === 'here') return <Badge tone="green">{t('staff.here')}</Badge>
  if (b.attendance === 'no_show') return <Badge tone="red">{t('staff.no_show')}</Badge>
  if (b.unpaid) return <Badge tone="amber">{t('staff.notPaid')}</Badge>
  return <Badge tone="blue">{t('staff.paid')}</Badge>
}

function WalkinSheet({ slots, total, courtName, onClose, onDone, onFailed }: {
  slots: SlotSelection[]
  total: number
  courtName: (id: number) => string
  onClose: () => void
  onDone: (code: string) => void
  onFailed: () => void
}) {
  const { t } = useI18n()
  const f = useFormat()
  const [method, setMethod] = useState<WalkinMethod | null>(null)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (!method) return setError(t('staff.walkin.chooseMethod'))
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ code: string }>('/api/admin/schedule/walkins', {
        method: 'POST',
        json: { slots: slots.map(({ courtId, date, minute }) => ({ courtId, date, minute })), method, name, phone },
      })
      onDone(r.code)
    } catch (err) {
      setError(t(errorKey(err)))
      setBusy(false)
      onFailed()
    }
  }

  return (
    <Sheet title={t('staff.walkin.record')} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <ul className="rounded-xl bg-brand-50 px-4 py-3">
          {[...slots].sort((a, b) => a.courtId - b.courtId || a.minute - b.minute).map((s) => (
            <li key={pickKey(s)}>{courtName(s.courtId)} · {f.range(s.minute, s.minute + 60)}</li>
          ))}
          <li className="mt-1 font-display text-2xl font-bold text-brand-950">{f.baht(total)}</li>
        </ul>
        <fieldset>
          <legend className="mb-1 font-medium">{t('staff.walkin.paidWith')}</legend>
          <div className="grid grid-cols-2 gap-2">
            {([['cash', Banknote], ['transfer', Landmark]] as const).map(([m, Icon]) => (
              <label key={m} className={cx('flex min-h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 px-2 py-2 text-center font-semibold has-focus-visible:ring-4 has-focus-visible:ring-brand-500/40', method === m ? 'border-lime-600 bg-lime text-brand-950' : 'border-brand-300 bg-white')}>
                <input type="radio" name="method" value={m} checked={method === m} onChange={() => { setMethod(m); setError(null) }} className="sr-only" />
                <Icon className="size-6" aria-hidden /> {methodLabel(t, m)}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label={t('staff.walkin.name')} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="off" />
        <Field label={t('staff.walkin.phone')} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} autoComplete="off" />
        {error && <Alert kind="error">{error}</Alert>}
        <Button type="submit" variant="accent" full loading={busy} className="text-lg">{t('staff.walkin.confirm', { amount: f.baht(total) })}</Button>
      </form>
    </Sheet>
  )
}

function BookingSheet({ b, date, name, court, onClose, onChanged }: { b: StaffDayBooking; date: string; name: string; court: string; onClose: () => void; onChanged: () => Promise<unknown> }) {
  const { t } = useI18n()
  const f = useFormat()
  const { data: me } = useMe()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmVoid, setConfirmVoid] = useState(false)
  const today = bkkToday()
  const started = date < today || (date === today && b.startMinute <= fromInstant(new Date()).minute)
  const canMark = b.status === 'confirmed' && date <= today && !!me?.permissions.includes('booking.checkin')

  async function run(key: string, fn: () => Promise<unknown>, close = false) {
    setBusy(key)
    setError(null)
    try {
      await fn()
      await onChanged()
      if (close) onClose()
    } catch (err) {
      setError(t(errorKey(err)))
    } finally {
      setBusy(null)
    }
  }
  const mark = (attendance: Attendance | null) => run(attendance ?? 'undo', () => api(`/api/admin/schedule/bookings/${b.bookingId}/attendance`, { method: 'PUT', json: { date, attendance } }), !!attendance)

  return (
    <Sheet title={name} onClose={onClose}>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge b={b} />
        {b.source === 'walkin' && <Badge>{t('staff.walkin')}</Badge>}
        {b.customer.shortId && <span className="font-mono text-sm text-gray-700">{b.customer.shortId}</span>}
      </div>
      <dl className="flex flex-col gap-1.5">
        {(
          [
            [t('book.time'), `${f.range(b.startMinute, b.endMinute)} · ${court}`],
            [t('booking.code'), b.code],
            b.unpaid
              ? [t('booking.toPayAtCounter'), f.baht(b.total)]
              : [t('booking.paid'), b.status === 'held' ? t('admin.day.held') : `${f.baht(b.total)} · ${methodLabel(t, b.paymentMethod)}`],
            ...(b.receiptNo ? [[t('receipt.no'), b.receiptNo] as const] : []),
            ...(b.note ? [[t('common.note'), b.note] as const] : []),
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="flex flex-wrap justify-between gap-x-4">
            <dt className="text-gray-700">{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      {me?.permissions.includes('booking.manage') && (
        <Link to={`/admin/bookings/${b.bookingId}`} className="self-start font-medium text-brand-700 underline underline-offset-4">{t('admin.bookings.open')}</Link>
      )}
      {b.customer.phone && (
        <a href={`tel:${b.customer.phone}`} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-brand-300 px-4 font-semibold text-brand-700"><Phone className="size-5" aria-hidden /> {b.customer.phone}</a>
      )}
      {error && <Alert kind="error">{error}</Alert>}
      {b.unpaid && me?.permissions.includes('booking.walkin') && (
        <div className="flex flex-col gap-2 rounded-xl border-2 border-amber-300 bg-amber-50 p-3">
          <p className="font-semibold text-amber-950">{t('staff.takePayment', { amount: f.baht(b.total) })}</p>
          <div className="flex gap-2">
            {(['cash', 'transfer'] as const).map((m) => (
              <Button key={m} variant="secondary" className="flex-1" loading={busy === `pay-${m}`} disabled={!!busy} onClick={() => void run(`pay-${m}`, () => api(`/api/admin/schedule/bookings/${b.bookingId}/payment`, { method: 'POST', json: { method: m } }))}>
                {methodLabel(t, m)}
              </Button>
            ))}
          </div>
        </div>
      )}
      {canMark &&
        (b.attendance ? (
          <Button variant="secondary" full loading={busy === 'undo'} onClick={() => void mark(null)}><Undo2 className="size-5" aria-hidden /> {t('staff.undoMark')}</Button>
        ) : (
          <div className="flex flex-col gap-2">
            <Button variant="accent" full className="text-lg" loading={busy === 'here'} disabled={!!busy} onClick={() => void mark('here')}><UserCheck className="size-6" aria-hidden /> {t('staff.checkIn')}</Button>
            {started && <Button variant="danger" full loading={busy === 'no_show'} disabled={!!busy} onClick={() => void mark('no_show')}><UserX className="size-5" aria-hidden /> {t('staff.no_show')}</Button>}
          </div>
        ))}
      {b.canVoid &&
        (confirmVoid ? (
          <div className="flex flex-col gap-2 rounded-xl border-2 border-red-200 p-3">
            <p>{t('staff.void.ask', { amount: f.baht(b.total) })}</p>
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => setConfirmVoid(false)}>{t('common.back')}</Button>
              <Button variant="danger" className="flex-1" loading={busy === 'void'} onClick={() => void run('void', () => api(`/api/admin/schedule/walkins/${b.bookingId}/void`, { method: 'POST', json: {} }), true)}>{t('staff.void')}</Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" className="self-center text-red-700!" onClick={() => setConfirmVoid(true)}>{t('staff.void')}</Button>
        ))}
    </Sheet>
  )
}
