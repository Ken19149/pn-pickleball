import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { localized, type BookingDto, type BookingStatus } from '@pnpb/shared'
import { api } from '../lib/api.ts'
import { useBooking, useBookingInfo, useMyBookings } from '../lib/booking.ts'
import { errorKey } from '../lib/errors.ts'
import { useFormat, useI18n } from '../lib/i18n.tsx'
import { queryClient, useMe, usePublicConfig } from '../lib/queries.ts'
import { Alert, Badge, Button, Card, PageTitle } from '../components/ui.tsx'
import { Loading } from './Book.tsx'

const TONE: Record<BookingStatus, 'green' | 'amber' | 'gray' | 'red' | 'blue'> = {
  held: 'amber',
  confirmed: 'green',
  cancelled: 'gray',
  expired: 'gray',
  completed: 'blue',
  no_show: 'red',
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

function RequireLogin({ children }: { children: React.ReactNode }) {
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
  const f = useFormat()
  const { data, isLoading, error } = useMyBookings()
  if (isLoading) return <Loading />
  if (error) return <Alert kind="error">{t(errorKey(error))}</Alert>
  const now = Date.now()
  const lastEnd = (b: BookingDto) => {
    const l = b.items[b.items.length - 1]
    return l ? new Date(`${l.date}T00:00:00+07:00`).getTime() + l.endMinute * 60_000 : 0
  }
  const upcoming = (data ?? []).filter((b) => (b.status === 'confirmed' || b.status === 'held') && lastEnd(b) > now).sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  const past = (data ?? []).filter((b) => !upcoming.includes(b))
  const row = (b: BookingDto) => (
    <Link key={b.id} to={`/bookings/${b.id}`} className="block rounded-2xl border-2 border-brand-100 bg-white p-4 shadow-sm hover:border-brand-500">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-lg font-bold">{b.code}</span>
        <StatusBadge status={b.status} />
      </div>
      <Items b={b} />
      <div className="mt-2 text-right font-display text-lg font-bold text-brand-950">{f.baht(b.totalAmount)}</div>
    </Link>
  )
  return (
    <div className="flex flex-col gap-5">
      <PageTitle>{t('bookings.title')}</PageTitle>
      <Link to="/book" className="flex min-h-14 items-center justify-center rounded-2xl bg-lime px-4 font-display text-lg font-bold text-brand-950 shadow-md">
        📅 {t('bookings.bookNow')}
      </Link>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-bold text-brand-950">{t('bookings.upcoming')}</h2>
        {upcoming.length ? upcoming.map(row) : <p className="text-gray-700">{t('bookings.empty')}</p>}
      </section>
      {past.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-bold text-brand-950">{t('bookings.past')}</h2>
          {past.map(row)}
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

function BookingDetailInner() {
  const { t } = useI18n()
  const f = useFormat()
  const navigate = useNavigate()
  const { id = '' } = useParams()
  const { data: b, isLoading, error, refetch } = useBooking(id)
  const { data: info } = useBookingInfo()
  const { data: cfg } = usePublicConfig()
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  if (isLoading) return <Loading />
  if (error || !b) return <Alert kind="error">{t(errorKey(error))}</Alert>

  async function act(kind: 'pay' | 'release') {
    setBusy(kind)
    setMsg(null)
    try {
      if (kind === 'pay') await api(`/api/me/bookings/${id}/test-pay`, { method: 'POST' })
      else await api(`/api/me/bookings/${id}`, { method: 'DELETE' })
      await queryClient.invalidateQueries({ queryKey: ['availability'] })
      await queryClient.invalidateQueries({ queryKey: ['my-bookings'] })
      if (kind === 'release') navigate('/book')
      else await refetch()
    } catch (err) {
      setMsg(t(errorKey(err)))
      await refetch()
    } finally {
      setBusy(null)
    }
  }

  const saved = b.baseAmount - b.totalAmount
  const canChange = new Date(b.canChangeUntil).getTime() > Date.now()

  return (
    <div className="flex flex-col gap-4">
      <Link to="/bookings" className="font-medium text-brand-700 underline underline-offset-4">← {t('bookings.title')}</Link>

      {b.status === 'confirmed' && (
        <div className="rounded-3xl border-4 border-lime bg-white p-5 text-center shadow-md">
          <div className="mx-auto mb-2 flex size-16 items-center justify-center rounded-full bg-lime text-4xl text-brand-950" aria-hidden>✓</div>
          <h1 className="text-2xl font-bold text-brand-950">{t('booking.status.confirmed')}</h1>
          <p className="mt-3 text-gray-800">{t('booking.code')}</p>
          <p className="font-mono text-4xl font-bold tracking-wider text-brand-950">{b.code}</p>
          <p className="mt-1 text-gray-800">{t('booking.showAtCounter')}</p>
        </div>
      )}

      {b.status === 'held' && b.holdExpiresAt && (
        <div className="rounded-3xl border-4 border-amber-500 bg-amber-50 p-5 text-center">
          <h1 className="text-2xl font-bold text-amber-950">{t('booking.status.held')}</h1>
          <div className="my-2 text-amber-950">
            <Countdown until={b.holdExpiresAt} onDone={() => void refetch()} />
          </div>
          <p className="text-amber-950">{t('booking.payWithin', { time: info?.rules.holdMinutes ?? 10 })}</p>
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
        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 border-t-2 border-gray-100 pt-3">
          <span className="font-semibold">{t('booking.total')}</span>
          <span className="text-right">
            <span className="font-display text-2xl font-bold text-brand-950">{f.baht(b.totalAmount)}</span>
            {saved > 0 && <span className="block text-sm font-medium text-lime-dark">{t('booking.youSave', { amount: f.baht(saved) })}</span>}
          </span>
        </div>
        {b.paidAt && <p className="mt-2 text-sm text-gray-700">{t('booking.paidAt', { when: f.dateTime(b.paidAt) })}</p>}
      </Card>

      {b.status === 'held' && (
        <div className="flex flex-col gap-3">
          <Alert kind="info">{t('booking.payComingSoon')}</Alert>
          {cfg && cfg.env !== 'prod' && (
            <Button variant="accent" full loading={busy === 'pay'} onClick={() => void act('pay')} className="font-display text-lg">
              {t('booking.testPay')}
            </Button>
          )}
          <Button
            variant="danger"
            loading={busy === 'release'}
            onClick={() => {
              if (confirm(t('booking.releaseConfirm'))) void act('release')
            }}
          >
            {t('booking.release')}
          </Button>
        </div>
      )}

      {b.status === 'confirmed' && (
        <Card>
          <p className="text-gray-900">{t('book.policy')}</p>
          <p className="mt-2 text-gray-900">
            {canChange ? t('booking.change', { when: f.dateTime(b.canChangeUntil) }) : t('booking.noChange', { hours: info?.rules.changeHoursBefore ?? 24 })}
          </p>
        </Card>
      )}

      {msg && <Alert kind="error">{msg}</Alert>}
    </div>
  )
}
