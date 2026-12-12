import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { addDays, bkkToday, daysBetween, localized, type BookingDto, type Cell } from '@pnpb/shared'
import { ApiErr, api } from '../lib/api.ts'
import { loadPicked, pickKey, savePicked, useAvailability, useBookingInfo, type Picked } from '../lib/booking.ts'
import { errorKey } from '../lib/errors.ts'
import { useFormat, useI18n } from '../lib/i18n.tsx'
import { queryClient, useMe } from '../lib/queries.ts'
import { Alert, Button, PageTitle, Spinner, cx } from '../components/ui.tsx'
import { ArrowRight, Check, RefreshCw, Tag } from 'lucide-react'

/** Booking page: date strip → court × hour grid → sticky summary bar. */
export function Book() {
  const { t, locale } = useI18n()
  const f = useFormat()
  const navigate = useNavigate()
  const { data: me } = useMe()
  const { data: info, error: infoError } = useBookingInfo()
  const [params, setParams] = useSearchParams()
  const today = info?.today ?? bkkToday()
  const date = params.get('date') && info && params.get('date')! >= today && params.get('date')! <= info.lastDate ? params.get('date')! : today
  const { data: day, isLoading, error: dayError, refetch } = useAvailability(info ? date : null)
  const [picked, setPicked] = useState<Picked[]>(loadPicked)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => savePicked(picked), [picked])

  // Drop selections that are no longer free (taken by someone else, or the hour has passed).
  useEffect(() => {
    if (!day) return
    setPicked((prev) => {
      const next = prev.filter((p) => {
        if (p.date < today) return false
        if (p.date !== day.date) return true
        const cell = day.slots.find((s) => s.minute === p.minute)?.cells.find((c) => c.courtId === p.courtId)
        return cell?.state === 'free'
      })
      return next.length === prev.length ? prev : next
    })
  }, [day, today])

  const dates = useMemo(() => (info ? Array.from({ length: daysBetween(info.today, info.lastDate) + 1 }, (_, i) => addDays(info.today, i)) : []), [info])
  const pickedKeys = useMemo(() => new Set(picked.map(pickKey)), [picked])
  const total = picked.reduce((n, p) => n + p.price, 0)
  const runningPromos = (info?.promotions ?? []).filter((p) => p.startDate <= date && p.endDate >= date)
  const stripRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    stripRef.current?.querySelector('[aria-current="date"]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [date, dates.length])

  function toggle(courtId: number, minute: number, cell: Cell) {
    if (cell.state !== 'free' || cell.price == null) return
    const p: Picked = { courtId, date, minute, price: cell.price, basePrice: cell.basePrice ?? cell.price }
    setError(null)
    setPicked((prev) => (pickedKeys.has(pickKey(p)) ? prev.filter((x) => pickKey(x) !== pickKey(p)) : [...prev, p]))
  }

  async function submit() {
    if (!me) {
      navigate(`/login?next=${encodeURIComponent(`/book?date=${date}`)}`)
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const b = await api<BookingDto>('/api/me/bookings', { method: 'POST', json: { slots: picked.map(({ courtId, date, minute }) => ({ courtId, date, minute })) } })
      setPicked([])
      await queryClient.invalidateQueries({ queryKey: ['availability'] })
      await queryClient.invalidateQueries({ queryKey: ['my-bookings'] })
      navigate(`/bookings/${b.id}`)
    } catch (err) {
      if (err instanceof ApiErr && err.code === 'DATE_NOT_BOOKABLE') setError(t('book.dateNotBookable', { days: info?.rules.daysAhead ?? 0 }))
      else setError(t(errorKey(err)))
      await queryClient.invalidateQueries({ queryKey: ['availability'] })
      await queryClient.invalidateQueries({ queryKey: ['booking-info'] })
    } finally {
      setSubmitting(false)
    }
  }

  if (infoError) return <Alert kind="error">{t(errorKey(infoError))}</Alert>
  if (!info) return <Loading />

  return (
    <div className={cx('flex flex-col gap-4', picked.length > 0 && 'pb-40')}>
      <PageTitle>{t('book.title')}</PageTitle>

      {runningPromos.map((p) => (
        <div key={p.id} className="flex items-start gap-3 rounded-2xl border-2 border-lime-200 bg-lime-light px-4 py-3">
          <Tag className="mt-1 size-6 shrink-0 text-lime-dark" aria-hidden />
          <div>
            <div className="font-display text-lg font-bold text-brand-950">{localized(p.name, locale)}</div>
            {p.description && <div className="text-gray-900">{localized(p.description, locale)}</div>}
          </div>
        </div>
      ))}

      <section aria-labelledby="pick-date">
        <h2 id="pick-date" className="mb-2 text-lg font-bold text-brand-950">{t('book.pickDate')}</h2>
        <div ref={stripRef} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-2">
          {dates.map((d) => {
            const has = picked.some((p) => p.date === d)
            const active = d === date
            return (
              <button
                key={d}
                aria-current={active ? 'date' : undefined}
                onClick={() => setParams({ date: d }, { replace: true })}
                className={cx(
                  'relative flex min-w-[4.5rem] shrink-0 flex-col items-center rounded-2xl border-2 px-2 py-2',
                  active ? 'border-brand-700 bg-brand-700 text-white' : 'border-line bg-white text-gray-900',
                )}
              >
                <span className="text-sm">{d === info.today ? t('book.today') : d === addDays(info.today, 1) ? t('book.tomorrow') : f.date(d, { weekday: 'short' })}</span>
                <span className="font-display text-2xl font-bold leading-tight">{f.date(d, { day: 'numeric' })}</span>
                <span className="text-sm">{f.date(d, { month: 'short' })}</span>
                {has && <span className="absolute right-1.5 top-1.5 size-3 rounded-full border-2 border-white bg-lime" aria-hidden />}
              </button>
            )
          })}
        </div>
      </section>

      <section aria-labelledby="pick-slots">
        <h2 id="pick-slots" className="text-lg font-bold text-brand-950">{t('book.pickSlots')}</h2>
        <p className="mb-2 text-gray-800">{t('book.pickSlotsHint')}</p>
        <Legend />
        {dayError ? (
          <Alert kind="error">{t(errorKey(dayError))}</Alert>
        ) : isLoading || !day ? (
          <Loading />
        ) : !day.open || !day.slots.length ? (
          <Alert kind="warning">{t('book.closedDay')}</Alert>
        ) : (
          <div className="-mx-4 overflow-x-auto px-4">
            <table className="w-full border-separate border-spacing-1.5">
              <thead>
                <tr>
                  <th scope="col" className="sticky left-0 z-10 w-16 bg-brand-50 text-left text-sm font-semibold text-gray-700">{t('book.time')}</th>
                  {day.courts.map((c) => (
                    <th key={c.id} scope="col" className="min-w-24 rounded-xl bg-brand-900 px-2 py-2 font-display font-semibold text-white">
                      {localized(c.name, locale)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {day.slots.map((row) => (
                  <tr key={row.minute}>
                    <th scope="row" className="sticky left-0 z-10 bg-brand-50 pr-1 text-left align-middle font-display font-semibold text-brand-950">
                      {f.time(row.minute)}
                    </th>
                    {row.cells.map((cell) => (
                      <td key={cell.courtId} className="p-0">
                        <SlotButton
                          cell={cell}
                          selected={pickedKeys.has(pickKey({ courtId: cell.courtId, date, minute: row.minute }))}
                          label={`${localized(day.courts.find((c) => c.id === cell.courtId)?.name, locale)} ${f.range(row.minute, row.minute + 60)}`}
                          onClick={() => toggle(cell.courtId, row.minute, cell)}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-sm text-gray-800">{t('book.priceInfo')} · {t('book.policy')}</p>
      </section>

      {error && (
        <div className="flex flex-col gap-2">
          <Alert kind="error">{error}</Alert>
          <Button variant="secondary" onClick={() => void refetch()}><RefreshCw className="size-5" aria-hidden /> {t('common.retry')}</Button>
        </div>
      )}

      {picked.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-line bg-white shadow-[0_-8px_24px_rgb(163_191_247/0.45)]">
          <div className="mx-auto flex max-w-3xl flex-col gap-2 px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <span className="font-medium text-gray-900">
                {t('book.selected', { n: picked.length })}
                {picked.some((p) => p.date !== date) && <span className="block text-sm text-gray-700">{t('book.otherDays')}</span>}
              </span>
              <span className="font-display text-2xl font-bold text-brand-950">{t('book.total', { amount: f.baht(total) })}</span>
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setPicked([])} className="shrink-0">{t('book.clear')}</Button>
              <Button variant="accent" full loading={submitting} onClick={() => void submit()} className="font-display text-lg">
                {me ? t('book.continue') : t('book.loginToBook')} <ArrowRight className="size-5 shrink-0" aria-hidden />
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function SlotButton({ cell, selected, label, onClick }: { cell: Cell; selected: boolean; label: string; onClick: () => void }) {
  const { t } = useI18n()
  const f = useFormat()
  const base = 'flex h-16 w-full flex-col items-center justify-center rounded-xl border-2 text-center leading-tight'
  if (cell.state === 'free' && cell.price != null) {
    const promo = cell.basePrice != null && cell.basePrice > cell.price
    return (
      <button
        onClick={onClick}
        aria-pressed={selected}
        aria-label={`${label} ${f.baht(cell.price)}`}
        className={cx(base, selected ? 'border-lime-600 bg-lime text-brand-950 shadow-inner' : 'border-brand-300 bg-white text-brand-900 hover:bg-brand-50')}
      >
        <span className="flex items-center gap-1 font-display text-lg font-bold">{selected && <Check className="size-4" strokeWidth={3} aria-hidden />}{cell.price.toLocaleString(f.tag)}</span>
        {promo && <span className={cx('text-xs line-through', selected ? 'text-brand-950/70' : 'text-gray-600')}>{cell.basePrice!.toLocaleString(f.tag)}</span>}
      </button>
    )
  }
  if (cell.state === 'booked') {
    return <div className={cx(base, 'stripes border-gray-300 bg-gray-200 text-sm font-medium text-gray-700')} aria-label={`${label} ${t('book.cell.booked')}`}>{t('book.cell.booked')}</div>
  }
  return <div className={cx(base, 'border-gray-200 bg-gray-100 text-gray-500')} aria-label={`${label} ${t('book.legend.unavailable')}`}>—</div>
}

function Legend() {
  const { t } = useI18n()
  const item = (cls: string, label: string) => (
    <span className="flex items-center gap-1.5">
      <span className={cx('inline-block size-5 rounded-md border-2', cls)} aria-hidden />
      {label}
    </span>
  )
  return (
    <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-900">
      {item('border-brand-300 bg-white', t('book.legend.free'))}
      {item('border-lime-600 bg-lime', t('book.legend.selected'))}
      {item('stripes border-gray-300 bg-gray-200', t('book.legend.booked'))}
      {item('border-gray-200 bg-gray-100', t('book.legend.unavailable'))}
    </div>
  )
}

export function Loading() {
  const { t } = useI18n()
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-gray-700">
      <Spinner /> {t('common.loading')}
    </div>
  )
}
