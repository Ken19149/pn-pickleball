import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { bkkToday, daysBetween, localized, type BookingDto, type BookingStatus, type PendingPayment, type TextKey } from '@pnpb/shared'
import { api } from '../lib/api.ts'
import { useBooking, useBookingInfo, useMyBookings, useMyTickets } from '../lib/booking.ts'
import { errorKey } from '../lib/errors.ts'
import { useFormat, useI18n } from '../lib/i18n.tsx'
import { queryClient, useMe, usePublicConfig } from '../lib/queries.ts'
import { Alert, Badge, Button, Card, PageTitle, cx } from '../components/ui.tsx'
import { Loading } from './Book.tsx'
import { CalendarClock, CalendarPlus, Check, ChevronRight, Download, ExternalLink, ReceiptText, Ticket } from 'lucide-react'
import { BackLink } from '../components/BackLink.tsx'

const TONE: Record<BookingStatus, 'green' | 'amber' | 'gray' | 'red' | 'blue'> = {
  held: 'amber',
  confirmed: 'green',
  cancelled: 'gray',
  expired: 'gray',
  completed: 'blue',
  no_show: 'red',
  changed: 'gray',
  ticket: 'blue',
}

function StatusBadge({ status }: { status: BookingStatus }) {
  const { t } = useI18n()
  return <Badge tone={TONE[status]}>{t(`booking.status.${status}`)}</Badge>
}

function Items({ b }: { b: BookingDto }) {
  const { locale } = useI18n()
  const f = useFormat()
  return (
    <ul className="flex flex-col gap-1.5">
      {b.items.map((i) => (
        <li key={i.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span>
            <span className="font-semibold">{f.date(i.date)}</span> · {f.range(i.startMinute, i.endMinute)} · {localized(i.courtName, locale)}
          </span>
          <span className="text-gray-800">{f.baht(i.price)}</span>
        </li>
      ))}
    </ul>
  )
}

/** Items grouped for reading: date → time range → courts ("10:00–11:00 · Court 2, Court 3"). */
function groupItems(b: BookingDto, locale: Parameters<typeof localized>[1]) {
  const dates = new Map<string, Map<string, { start: number; end: number; courts: string[] }>>()
  for (const i of b.items) {
    const day = dates.get(i.date) ?? new Map()
    const key = `${i.startMinute}-${i.endMinute}`
    const slot = day.get(key) ?? { start: i.startMinute, end: i.endMinute, courts: [] }
    slot.courts.push(localized(i.courtName, locale))
    day.set(key, slot)
    dates.set(i.date, day)
  }
  return [...dates.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, slots]) => ({ date, slots: [...slots.values()].sort((a, b) => a.start - b.start) }))
}

/** Calendar-page tile: WED / 16 / DEC. */
function DateTile({ date, muted }: { date: string; muted: boolean }) {
  const f = useFormat()
  return (
    <div
      className={cx(
        'flex w-16 shrink-0 flex-col items-center justify-center self-start rounded-xl py-1.5 leading-tight',
        muted ? 'bg-gray-100 text-gray-700' : 'bg-brand-800 text-white',
      )}
      aria-hidden
    >
      <span className="text-xs font-semibold uppercase">{f.date(date, { weekday: 'short' })}</span>
      <span className="font-display text-2xl font-bold">{f.date(date, { day: 'numeric' })}</span>
      <span className="text-xs font-semibold uppercase">{f.date(date, { month: 'short' })}</span>
    </div>
  )
}

/** One booking in My bookings: when and where first, then status, reference and price. */
function BookingCard({ b, upcoming }: { b: BookingDto; upcoming: boolean }) {
  const { t, locale } = useI18n()
  const f = useFormat()
  const today = bkkToday()
  const nowMin = (() => {
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date())
    return Number(p.find((x) => x.type === 'hour')!.value) * 60 + Number(p.find((x) => x.type === 'minute')!.value)
  })()
  const when = (date: string, slots: { start: number; end: number }[]) => {
    const n = daysBetween(today, date)
    if (n === 0 && slots.some((s) => s.start <= nowMin && nowMin < s.end)) return t('bookings.playingNow')
    return n === 0 ? t('book.today') : n === 1 ? t('book.tomorrow') : n > 1 ? t('bookings.inDays', { n }) : null
  }
  const groups = groupItems(b, locale)
  return (
    <Link
      to={`/bookings/${b.id}`}
      className={cx('block rounded-2xl border-2 bg-white p-4 shadow-sm hover:border-brand-400', b.status === 'held' ? 'border-amber-300' : 'border-line')}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        {upcoming ? (
          <span className="font-bold text-lime-dark">{groups[0] ? when(groups[0].date, groups[0].slots) : null}</span>
        ) : (
          <span className="text-sm text-gray-600">{t('bookings.ref', { code: b.code })}</span>
        )}
        <StatusBadge status={b.status} />
      </div>
      <div className="flex flex-col gap-3">
        {groups.map(({ date, slots }, gi) => {
          const label = upcoming && gi > 0 ? when(date, slots) : null
          return (
            <div key={date} className="flex gap-3">
              <DateTile date={date} muted={!upcoming} />
              <div className="min-w-0 flex-1">
                {label && <div className="font-bold text-lime-dark">{label}</div>}
                <div className="sr-only">{f.date(date, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
                <ul className="flex flex-col gap-2">
                  {slots.map((s) => (
                    <li key={s.start}>
                      <div className={cx('font-display text-xl font-bold', upcoming ? 'text-brand-950' : 'text-gray-800')}>{f.range(s.start, s.end)}</div>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {s.courts.map((c) => (
                          <span key={c} className="rounded-full bg-brand-100 px-2.5 py-0.5 text-sm font-semibold text-brand-900">{c}</span>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 border-t-2 border-line pt-2.5">
        <span className="text-sm text-gray-600">{upcoming && t('bookings.ref', { code: b.code })}</span>
        <span className="ml-auto flex items-center gap-1.5">
          <span className="font-display text-lg font-bold text-brand-950">{f.baht(b.totalAmount)}</span>
          <ChevronRight className="size-5 text-brand-700" aria-hidden />
        </span>
      </div>
    </Link>
  )
}

export function RequireLogin({ children }: { children: React.ReactNode }) {
  const { data: me, isLoading } = useMe()
  const loc = useLocation()
  if (isLoading) return <Loading />
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />
  return <>{children}</>
}

export function MyBookings() {
  return (
    <RequireLogin>
      <MyBookingsInner />
    </RequireLogin>
  )
}

function MyBookingsInner() {
  const { t } = useI18n()
  const { data, isLoading, error } = useMyBookings()
  const { data: tickets } = useMyTickets()
  const activeTickets = (tickets ?? []).filter((x) => x.status === 'active')
  if (isLoading) return <Loading />
  if (error) return <Alert kind="error">{t(errorKey(error))}</Alert>
  const now = Date.now()
  const lastEnd = (b: BookingDto) => {
    const l = b.items[b.items.length - 1]
    return l ? new Date(`${l.date}T00:00:00+07:00`).getTime() + l.endMinute * 60_000 : 0
  }
  const upcoming = (data ?? []).filter((b) => (b.status === 'confirmed' || b.status === 'held') && lastEnd(b) > now).sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  const past = (data ?? []).filter((b) => !upcoming.includes(b))
  return (
    <div className="flex flex-col gap-5">
      <PageTitle>{t('bookings.title')}</PageTitle>
      <Link to="/book" className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-lime px-4 font-display text-lg font-bold text-brand-950 shadow-md">
        <CalendarPlus className="size-6 shrink-0" aria-hidden /> {t('bookings.bookNow')}
      </Link>
      {activeTickets.length > 0 && (
        <Link to="/tickets" className="flex min-h-12 items-center gap-3 rounded-2xl border-2 border-brand-300 bg-white px-4 py-2 font-semibold text-brand-900 shadow-sm">
          <Ticket className="size-6 shrink-0 text-brand-700" aria-hidden />
          <span className="flex-1">{t('tickets.youHave', { hours: activeTickets.reduce((n, x) => n + x.remainingHours, 0) })}</span>
          <ArrowRightIcon />
        </Link>
      )}
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-bold text-brand-950">{t('bookings.upcoming')}</h2>
        {upcoming.length ? upcoming.map((b) => <BookingCard key={b.id} b={b} upcoming />) : <p className="text-gray-700">{t('bookings.empty')}</p>}
      </section>
      {past.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-bold text-brand-950">{t('bookings.past')}</h2>
          {past.map((b) => <BookingCard key={b.id} b={b} upcoming={false} />)}
        </section>
      )}
    </div>
  )
}

export function BookingDetail() {
  return (
    <RequireLogin>
      <BookingDetailInner />
    </RequireLogin>
  )
}

function Countdown({ until, onDone }: { until: string; onDone: () => void }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const left = Math.max(0, new Date(until).getTime() - now)
  useEffect(() => {
    if (left === 0) onDone()
  }, [left === 0]) // eslint-disable-line react-hooks/exhaustive-deps
  const m = Math.floor(left / 60_000)
  const s = Math.floor((left % 60_000) / 1000)
  return (
    <span className="font-mono text-4xl font-bold tabular-nums" role="timer" aria-live="off">
      {m}:{String(s).padStart(2, '0')}
    </span>
  )
}

/** "PromptPay" / "Cash" … for a stored payment method. */
export function methodLabel(t: (k: TextKey) => string, method: string | null) {
  return method && ['promptpay', 'test', 'cash', 'transfer', 'ticket', 'credit'].includes(method) ? t(`pay.method.${method}` as TextKey) : (method ?? '—')
}

const hoursOf = (b: BookingDto) => b.items.reduce((n, i) => n + (i.endMinute - i.startMinute) / 60, 0)

function ArrowRightIcon() {
  return <span aria-hidden className="text-xl text-brand-700">›</span>
}

/** Held booking: use one of my tickets for it. */
function TicketPicker({ b, onError }: { b: BookingDto; onError: (m: string | null) => void }) {
  const { t } = useI18n()
  const f = useFormat()
  const { data: tickets } = useMyTickets()
  const [busy, setBusy] = useState(false)
  const usable = (tickets ?? []).filter((x) => x.status === 'active' && x.remainingHours > 0)
  if (!usable.length && !b.usedTicket) return null
  async function choose(ticketId: string | null) {
    setBusy(true)
    onError(null)
    try {
      queryClient.setQueryData(['booking', b.id], await api<BookingDto>(`/api/me/bookings/${b.id}/use-ticket`, { method: 'POST', json: { ticketId } }))
    } catch (err) {
      onError(t(errorKey(err)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title={<span className="flex items-center gap-2"><Ticket className="size-5 text-brand-700" aria-hidden /> {t('tickets.use')}</span>}>
      <div className="flex flex-col gap-2" role="radiogroup" aria-label={t('tickets.use')}>
        {[{ id: null as string | null, label: t('tickets.dontUse') }, ...usable.map((x) => ({ id: x.id as string | null, label: t('tickets.option', { code: x.code, hours: x.remainingHours, amount: f.baht(x.remainingValue) }) }))].map((o) => {
          const on = (b.usedTicket?.id ?? null) === o.id
          return (
            <label key={o.id ?? 'none'} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-2 px-3 py-2 ${on ? 'border-brand-700 bg-brand-50' : 'border-line bg-white'}`}>
              <input type="radio" name="ticket" className="size-5 accent-brand-700" checked={on} disabled={busy} onChange={() => void choose(o.id)} />
              <span className="font-medium">{o.label}</span>
            </label>
          )
        })}
      </div>
      {b.usedTicket && b.amountDue > 0 && <p className="mt-2 text-sm text-gray-700">{t('tickets.payDifference', { amount: f.baht(b.amountDue) })}</p>}
    </Card>
  )
}

/** Before the QR: the no-refund rule must be accepted. */
function PayStart({ b, onPay, busy }: { b: BookingDto; onPay: () => void; busy: boolean }) {
  const { t } = useI18n()
  const f = useFormat()
  const { data: cfg } = usePublicConfig()
  const [agree, setAgree] = useState(false)
  if (cfg && !cfg.payments) return <Alert kind="warning">{t('pay.unavailable')}</Alert>
  return (
    <Card>
      <p className="mb-3 text-gray-900">{t('book.policy')}</p>
      <label className="mb-4 flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border-2 border-line bg-brand-50 p-3">
        <input type="checkbox" className="mt-1 size-6 shrink-0 accent-brand-700" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
        <span className="font-medium">{t('pay.agree')}</span>
      </label>
      <Button variant="accent" full disabled={!agree} loading={busy} onClick={onPay} className="font-display text-lg">
        {t('pay.button', { amount: f.baht(b.amountDue) })}
      </Button>
    </Card>
  )
}

/** The PromptPay QR. An <img> (not a canvas) so it can be long-pressed and saved. */
function PromptPayPanel({ code, payment, onTestPay, busy }: { code: string; payment: PendingPayment; onTestPay: () => void; busy: boolean }) {
  const { t } = useI18n()
  const f = useFormat()
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    QRCode.toDataURL(payment.qrData, { width: 640, margin: 2, errorCorrectionLevel: 'M' }).then(setSrc, () => setSrc(null))
  }, [payment.qrData])
  return (
    <Card>
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="w-full rounded-xl bg-[#113566] py-2 font-display text-lg font-bold tracking-wide text-white">PromptPay · {t('pay.scanTitle')}</div>
        {src ? <img src={src} alt={`PromptPay QR ${code}`} className="aspect-square w-full max-w-72 rounded-lg border-2 border-line" /> : <div className="aspect-square w-full max-w-72 animate-pulse rounded-lg bg-gray-100" />}
        <p className="font-display text-3xl font-bold text-brand-950">{f.baht(payment.amount)}</p>
        {src && (
          <a href={src} download={`PromptPay-${code}.png`} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-brand-300 px-4 font-semibold text-brand-700">
            <Download className="size-5 shrink-0" aria-hidden /> {t('pay.saveQr')}
          </a>
        )}
        <ol className="w-full list-decimal space-y-1.5 pl-6 text-left text-gray-900">
          <li>{t('pay.step1')}</li>
          <li>{t('pay.step2')}</li>
          <li>{t('pay.step3')}</li>
        </ol>
        <p className="flex items-center gap-2 font-medium text-brand-800" role="status">
          <span className="inline-block size-3 animate-ping rounded-full bg-lime" aria-hidden /> {t('pay.waiting')}
        </p>
        {payment.provider === 'stripe' && payment.testMode && (
          <>
            <Alert kind="info">{t('pay.stripeTest')}</Alert>
            {/^https:\/\//.test(payment.qrData) && (
              <a href={payment.qrData} target="_blank" rel="noopener noreferrer" className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-brand-300 px-4 font-semibold text-brand-700">
                <ExternalLink className="size-5 shrink-0" aria-hidden /> {t('pay.openTestPage')}
              </a>
            )}
          </>
        )}
        {payment.provider === 'fake' && (
          <>
            <Alert kind="info">{t('pay.fakeTest')}</Alert>
            <Button variant="accent" full loading={busy} onClick={onTestPay}>{t('booking.testPay')}</Button>
          </>
        )}
      </div>
    </Card>
  )
}

function BookingDetailInner() {
  const { t } = useI18n()
  const f = useFormat()
  const navigate = useNavigate()
  const { id = '' } = useParams()
  const { data: b, isLoading, error, refetch } = useBooking(id)
  const { data: info } = useBookingInfo()
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  if (isLoading) return <Loading />
  if (error || !b) return <Alert kind="error">{t(errorKey(error))}</Alert>

  async function act(kind: 'start' | 'testPay' | 'release' | 'confirm' | 'ticket') {
    setBusy(kind)
    setMsg(null)
    try {
      if (kind === 'start') queryClient.setQueryData(['booking', id], await api<BookingDto>(`/api/me/bookings/${id}/pay`, { method: 'POST' }))
      else if (kind === 'testPay') await api(`/api/me/bookings/${id}/test-pay`, { method: 'POST' })
      else if (kind === 'confirm') queryClient.setQueryData(['booking', id], await api<BookingDto>(`/api/me/bookings/${id}/confirm`, { method: 'POST' }))
      else if (kind === 'ticket') queryClient.setQueryData(['booking', id], await api<BookingDto>(`/api/me/bookings/${id}/ticket`, { method: 'POST' }))
      else await api(`/api/me/bookings/${id}`, { method: 'DELETE' })
      await queryClient.invalidateQueries({ queryKey: ['availability'] })
      await queryClient.invalidateQueries({ queryKey: ['my-bookings'] })
      await queryClient.invalidateQueries({ queryKey: ['my-tickets'] })
      if (kind === 'release') navigate(b?.replaces ? `/bookings/${b.replaces.id}` : '/book')
      else if (kind === 'testPay') await refetch()
    } catch (err) {
      setMsg(t(errorKey(err)))
      await refetch()
    } finally {
      setBusy(null)
    }
  }

  const saved = b.baseAmount - b.totalAmount

  return (
    <div className="flex flex-col gap-4">
      <BackLink to="/bookings">{t('bookings.title')}</BackLink>

      {b.status === 'confirmed' && (
        <div className="rounded-3xl border-2 border-lime-200 bg-lime-light/40 p-5 text-center shadow-md">
          <div className="mx-auto mb-2 flex size-16 items-center justify-center rounded-full bg-lime text-brand-950" aria-hidden><Check className="size-9" strokeWidth={3} /></div>
          <h1 className="text-2xl font-bold text-brand-950">{t('booking.status.confirmed')}</h1>
          <p className="mt-3 text-gray-800">{t('booking.code')}</p>
          <p className="font-mono text-4xl font-bold tracking-wider text-brand-950">{b.code}</p>
          <p className="mt-1 text-gray-800">{t('booking.showAtCounter')}</p>
          {b.receiptNo && (
            <Link to={`/bookings/${b.id}/receipt`} className="mt-4 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-brand-300 px-5 font-semibold text-brand-700">
              <ReceiptText className="size-5 shrink-0" aria-hidden /> {t('receipt.view')}
            </Link>
          )}
        </div>
      )}

      {b.status === 'held' && b.holdExpiresAt && (
        <div className="rounded-3xl border-2 border-amber-200 bg-amber-50 p-5 text-center">
          <h1 className="text-2xl font-bold text-amber-950">{t('booking.status.held')}</h1>
          <div className="my-2 text-amber-950">
            <Countdown until={b.holdExpiresAt} onDone={() => void refetch()} />
          </div>
          <p className="text-amber-950">{t('booking.payWithin', { time: info?.rules.holdMinutes ?? 10 })}</p>
        </div>
      )}

      {b.status === 'changed' && (
        <div className="flex flex-col gap-3">
          <PageTitle>{t('booking.status.changed')}</PageTitle>
          {b.replacedBy && (
            <Link to={`/bookings/${b.replacedBy.id}`} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-lime px-4 font-display font-bold text-brand-950">
              <CalendarClock className="size-5 shrink-0" aria-hidden /> {t('change.movedTo', { code: b.replacedBy.code })}
            </Link>
          )}
        </div>
      )}

      {b.status === 'ticket' && (
        <div className="flex flex-col gap-3">
          <PageTitle>{t('booking.status.ticket')}</PageTitle>
          <Link to="/tickets" className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-lime px-4 font-display font-bold text-brand-950">
            <Ticket className="size-5 shrink-0" aria-hidden /> {t('tickets.turnedInto', { code: b.ticket?.code ?? '' })}
          </Link>
        </div>
      )}

      {(b.status === 'expired' || b.status === 'cancelled') && (
        <div className="flex flex-col gap-3">
          <PageTitle>{t(`booking.status.${b.status}`)}</PageTitle>
          {b.status === 'expired' && <Alert kind="warning">{t('booking.expiredHelp')}</Alert>}
          <Link to="/book" className="flex min-h-12 items-center justify-center rounded-xl bg-lime px-4 font-display font-bold text-brand-950">
            {t('booking.bookAgain')}
          </Link>
        </div>
      )}

      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span>
            {t('booking.code')}: <span className="font-mono font-bold">{b.code}</span>
          </span>
          <StatusBadge status={b.status} />
        </div>
        <Items b={b} />
        {b.creditAmount > 0 && (
          <div className="mt-3 flex flex-col gap-1 border-t-2 border-line pt-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span>{t('booking.price')}</span>
              <span>{f.baht(b.totalAmount)}</span>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span>{b.usedTicket ? t('booking.creditTicket', { code: b.usedTicket.code, hours: b.usedTicket.hours }) : t('booking.creditChange', { code: b.replaces?.code ?? '' })}</span>
              <span>−{f.baht(b.creditAmount)}</span>
            </div>
            {b.creditAmount > b.totalAmount && b.replaces && <p className="text-sm text-gray-700">{t('change.noRefund')}</p>}
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 border-t-2 border-line pt-3">
          <span className="font-semibold">{b.paidAt ? t('booking.paid') : t('booking.total')}</span>
          <span className="text-right">
            <span className="font-display text-2xl font-bold text-brand-950">{f.baht(b.amountDue)}</span>
            {saved > 0 && <span className="block text-sm font-medium text-lime-dark">{t('booking.youSave', { amount: f.baht(saved) })}</span>}
          </span>
        </div>
        {b.paidAt && (
          <p className="mt-2 text-sm text-gray-700">
            {t('booking.paidAt', { when: f.dateTime(b.paidAt) })} · {methodLabel(t, b.paymentMethod)}
            {b.receiptNo && <> · {b.receiptNo}</>}
          </p>
        )}
      </Card>

      {b.status === 'held' && (
        <div className="flex flex-col gap-3">
          {!b.replaces && <TicketPicker b={b} onError={setMsg} />}
          {b.amountDue === 0 ? (
            <Card>
              <p className="mb-3 text-gray-900">{b.replaces ? t('change.confirmHint') : t('tickets.confirmHint')}</p>
              <Button variant="accent" full loading={busy === 'confirm'} onClick={() => void act('confirm')} className="font-display text-lg">
                <Check className="size-5 shrink-0" strokeWidth={3} aria-hidden /> {b.replaces ? t('change.confirm') : t('tickets.confirm')}
              </Button>
            </Card>
          ) : b.payment ? (
            <PromptPayPanel code={b.code} payment={b.payment} busy={busy === 'testPay'} onTestPay={() => void act('testPay')} />
          ) : (
            <PayStart b={b} busy={busy === 'start'} onPay={() => void act('start')} />
          )}
          <Button
            variant="danger"
            loading={busy === 'release'}
            onClick={() => {
              if (confirm(t('booking.releaseConfirm'))) void act('release')
            }}
          >
            {b.replaces ? t('change.cancel') : t('booking.release')}
          </Button>
        </div>
      )}

      {b.status === 'confirmed' && (
        <Card title={t('booking.cantCome')}>
          <div className="flex flex-col gap-3">
            {b.canChange && (
              <div>
                <Link to={`/book?change=${b.id}&date=${b.items[0]?.date ?? ''}`} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-brand-300 bg-white px-4 font-semibold text-brand-900">
                  <CalendarClock className="size-5 shrink-0" aria-hidden /> {t('change.button')}
                </Link>
                <p className="mt-1 text-sm text-gray-700">{t('change.until', { when: f.dateTime(b.canChangeUntil), n: b.changesLeft })}</p>
              </div>
            )}
            {b.canTicket && (
              <div>
                <Button
                  variant="secondary"
                  full
                  loading={busy === 'ticket'}
                  onClick={() => {
                    if (confirm(t('tickets.convertConfirm', { hours: hoursOf(b) }))) void act('ticket')
                  }}
                >
                  <Ticket className="size-5 shrink-0" aria-hidden /> {t('tickets.convert', { hours: hoursOf(b) })}
                </Button>
                <p className="mt-1 text-sm text-gray-700">{t('tickets.convertHint', { when: f.dateTime(b.canTicketUntil) })}</p>
              </div>
            )}
            {!b.canChange && !b.canTicket && (
              <p className="text-gray-900">
                {b.changesLeft === 0 && new Date(b.canChangeUntil).getTime() > Date.now() ? t('change.noneLeft') : t('booking.noChange', { hours: info?.rules.changeHoursBefore ?? 24 })}
              </p>
            )}
            <p className="text-sm text-gray-700">{t('booking.otherPlayer')}</p>
          </div>
        </Card>
      )}

      {msg && <Alert kind="error">{msg}</Alert>}
    </div>
  )
}
