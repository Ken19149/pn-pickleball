import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { addDays, bkkToday, daysBetween, localized, type BookingDto, type Cell } from '@pnpb/shared'
import { ApiErr, api } from '../lib/api.ts'
import { loadPicked, pickKey, savePicked, useAvailability, useBooking, useBookingInfo, type Picked } from '../lib/booking.ts'
import { errorKey } from '../lib/errors.ts'
import { useFormat, useI18n } from '../lib/i18n.tsx'
import { queryClient, useMe } from '../lib/queries.ts'
import { Alert, Button, PageTitle, Spinner, cx } from '../components/ui.tsx'
import { ArrowRight, CalendarClock, Check, RefreshCw, Tag, Ticket, X } from 'lucide-react'
import { BackLink } from '../components/BackLink.tsx'

/** Booking page: date strip → court × hour grid → sticky summary bar. */
export function Book() {
  const { t, locale } = useI18n()
  const f = useFormat()
  const navigate = useNavigate()
  const { data: me } = useMe()
  const { data: info, error: infoError } = useBookingInfo()
  const [params, setParams] = useSearchParams()
  // ?change=<booking id>: pick new times for a paid booking. ?ticket=<id>: pay with a ticket.
  const changeId = me ? params.get('change') : null
  const ticketId = params.get('ticket')
  const { data: changing } = useBooking(changeId ?? '', !!changeId)
  const today = info?.today ?? bkkToday()
  const date = params.get('date') && info && params.get('date')! >= today && params.get('date')! <= info.lastDate ? params.get('date')! : today
  const { data: day, isLoading, error: dayError, refetch } = useAvailability(info ? date : null, changeId)
  const [picked, setPicked] = useState<Picked[]>(() => loadPicked(changeId))
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const keep = (extra: Record<string, string>) => ({ ...(changeId ? { change: changeId } : {}), ...(ticketId ? { ticket: ticketId } : {}), ...extra })

  useEffect(() => savePicked(picked, changeId), [picked, changeId])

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
  const credit = changing?.totalAmount ?? 0
  // Today: hours that have already passed are left out, so the grid starts at the next hour.
  const slots = day ? (day.date === today ? day.slots.filter((r) => r.cells.some((c) => c.state !== 'past')) : day.slots) : []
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
      navigate(`/login?next=${encodeURIComponent(`/book?${new URLSearchParams(keep({ date }))}`)}`)
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const slots = picked.map(({ courtId, date, minute }) => ({ courtId, date, minute }))
      const b = await api<BookingDto>('/api/me/bookings', { method: 'POST', json: { slots, ...(changeId ? { replaces: changeId } : {}) } })
      // Booking with a ticket: apply it straight away (the customer can still switch it off).
      if (ticketId && !changeId) await api(`/api/me/bookings/${b.id}/use-ticket`, { method: 'POST', json: { ticketId } }).catch(() => {})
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
  if (changing && !changing.canChange) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink to={`/bookings/${changing.id}`}>{changing.code}</BackLink>
        <Alert kind="warning">{t('change.notAllowed')}</Alert>
      </div>
    )
  }

  return (
    <div className={cx('flex flex-col gap-3', picked.length > 0 && 'pb-48')}>
      {changing && <BackLink to={`/bookings/${changing.id}`}>{changing.code}</BackLink>}
      {/* The header already says where we are; a plain booking goes straight to the days and the grid. */}
      {changing ? (
        <PageTitle sub={t('change.sub', { code: changing.code, amount: f.baht(changing.totalAmount) })}>{t('change.title')}</PageTitle>
      ) : (
        <h1 className="sr-only">{t('book.title')}</h1>
      )}
      {changing && (
        <div className="flex items-start gap-3 rounded-2xl border-2 border-brand-200 bg-white px-4 py-3">
          <CalendarClock className="mt-0.5 size-6 shrink-0 text-brand-700" aria-hidden />
          <p className="text-gray-900">{t('change.howTo')}</p>
        </div>
      )}
      {ticketId && !changing && (
        <div className="flex items-start gap-3 rounded-2xl border-2 border-brand-200 bg-white px-4 py-3">
          <Ticket className="mt-0.5 size-6 shrink-0 text-brand-700" aria-hidden />
          <p className="text-gray-900">{t('tickets.bookHint')}</p>
        </div>
      )}

      {runningPromos.map((p) => (
        <div key={p.id} className="flex items-start gap-2 rounded-xl border-2 border-lime-200 bg-lime-light px-3 py-2 text-sm text-gray-900">
          <Tag className="mt-0.5 size-5 shrink-0 text-lime-dark" aria-hidden />
          <p>
            <span className="font-display font-bold text-brand-950">{localized(p.name, locale)}</span>
            {p.description && <> · {localized(p.description, locale)}</>}
          </p>
        </div>
      ))}

      <section aria-labelledby="pick-date">
        <h2 id="pick-date" className="sr-only">{t('book.pickDate')}</h2>
        <div ref={stripRef} className="-mx-4 flex gap-1.5 overflow-x-auto px-4 py-1">
          {dates.map((d) => {
            const has = picked.some((p) => p.date === d)
            const active = d === date
            return (
              <button
                key={d}
                aria-current={active ? 'date' : undefined}
                onClick={() => setParams(keep({ date: d }), { replace: true })}
                className={cx(
                  // Same width for every day (in rem, so it grows with the phone's text size); "Today" replaces the month.
                  'relative flex w-[3.75rem] shrink-0 flex-col items-center rounded-2xl border-2 py-1.5 leading-tight',
                  active ? 'border-brand-700 bg-brand-700 text-white' : 'border-line bg-white text-gray-900',
                )}
              >
                <span className="text-sm">{f.date(d, { weekday: 'short' })}</span>
                <span className="font-display text-2xl font-bold">{f.date(d, { day: 'numeric' })}</span>
                {d === info.today ? (
                  <span className={cx('text-xs font-bold', active ? 'text-lime' : 'text-brand-700')}>{t('book.today')}</span>
                ) : (
                  <span className="text-xs">{f.date(d, { month: 'short' })}</span>
                )}
                {has && <span className="absolute right-1.5 top-1.5 size-3 rounded-full border-2 border-white bg-lime" aria-hidden />}
              </button>
            )
          })}
        </div>
      </section>

      <section aria-labelledby="pick-slots">
        <h2 id="pick-slots" className="sr-only">{t('book.pickSlots')}</h2>
        <p className="mb-1.5 text-sm text-gray-800">{t('book.pickSlotsHint')}</p>
        {dayError ? (
          <Alert kind="error">{t(errorKey(dayError))}</Alert>
        ) : isLoading || !day ? (
          <Loading />
        ) : !day.open || !day.slots.length ? (
          <Alert kind="warning">{t('book.closedDay')}</Alert>
        ) : !slots.length ? (
          <Alert kind="info">{t('book.noMoreToday')}</Alert>
        ) : (
          <div className="-mx-4 overflow-x-auto overscroll-x-contain">
            {/* Cells are padded instead of border-spaced so the frozen time column has no gaps for the scrolled courts to show through. */}
            {/* Fixed layout: every court column gets the same width; the table only scrolls once they would drop below ~4rem (very large text). */}
            <table className="w-full table-fixed border-separate border-spacing-0" style={{ minWidth: `${5 + day.courts.length * 4}rem` }}>
              <colgroup>
                <col className="w-[4.25rem]" />
                {day.courts.map((c) => <col key={c.id} />)}
                <col className="w-3" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" className={cx(timeCol, 'pb-1 align-bottom text-sm font-semibold text-gray-700')}>{t('book.time')}</th>
                  {day.courts.map((c) => (
                    <th key={c.id} scope="col" className="p-[3px] pb-1">
                      <div className="flex min-h-full items-center justify-center rounded-xl bg-brand-900 px-1 py-2 text-center font-display text-sm font-semibold leading-tight text-white sm:text-base">
                        {localized(c.name, locale)}
                      </div>
                    </th>
                  ))}
                  <td aria-hidden />
                </tr>
              </thead>
              <tbody>
                {slots.map((row) => (
                  <tr key={row.minute}>
                    <th scope="row" className={cx(timeCol, 'font-display font-semibold text-brand-950')}>
                      {f.time(row.minute)}
                    </th>
                    {row.cells.map((cell) => (
                      <td key={cell.courtId} className="p-[3px]">
                        <SlotButton
                          cell={cell}
                          selected={pickedKeys.has(pickKey({ courtId: cell.courtId, date, minute: row.minute }))}
                          label={`${localized(day.courts.find((c) => c.id === cell.courtId)?.name, locale)} ${f.range(row.minute, row.minute + 60)}`}
                          onClick={() => toggle(cell.courtId, row.minute, cell)}
                        />
                      </td>
                    ))}
                    <td aria-hidden />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Legend />
        <p className="mt-2 text-sm text-gray-800">{t('book.priceInfo')} · {t('book.policy')}</p>
      </section>

      {error && (
        <div className="flex flex-col gap-2">
          <Alert kind="error">{error}</Alert>
          <Button variant="secondary" onClick={() => void refetch()}><RefreshCw className="size-5" aria-hidden /> {t('common.retry')}</Button>
        </div>
      )}

      {picked.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-line bg-white shadow-[0_-8px_24px_rgb(163_191_247/0.45)]">
          <div className="mx-auto flex max-w-3xl flex-col gap-2 px-4 py-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-sm font-medium text-gray-900 sm:text-base">
                {t('book.selected', { n: picked.length })}
                {picked.some((p) => p.date !== date) && <span className="block text-sm text-gray-700">{t('book.otherDays')}</span>}
              </span>
              <span className="whitespace-nowrap font-display text-lg font-bold text-brand-950 sm:text-2xl">{t('book.total', { amount: f.baht(total) })}</span>
            </div>
            {changing && (
              <p className="text-right text-gray-900">
                {t('change.credit', { amount: f.baht(credit) })} · <span className="font-semibold">{total > credit ? t('change.toPay', { amount: f.baht(total - credit) }) : t('change.nothingToPay')}</span>
                {total < credit && <span className="block text-sm text-amber-800">{t('change.noRefund')}</span>}
              </p>
            )}
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setPicked([])} aria-label={t('book.clear')} title={t('book.clear')} className="shrink-0 px-3! sm:px-5!">
                <X className="size-5" aria-hidden /><span className="hidden sm:inline">{t('book.clear')}</span>
              </Button>
              <Button variant="accent" full loading={submitting} onClick={() => void submit()} className="px-3! font-display leading-tight sm:text-lg">
                {!me ? t('book.loginToBook') : changing ? t('change.continue') : t('book.continue')} <ArrowRight className="size-5 shrink-0" aria-hidden />
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Frozen first column: opaque, padded to line up with the page, with a soft edge so courts slide under it. */
export const timeCol = 'sticky left-0 z-10 bg-brand-50 py-[3px] pl-4 pr-1 text-left align-middle whitespace-nowrap shadow-[6px_0_6px_-6px_rgb(163_191_247/0.9)]'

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
        aria-label={`${label} ${f.baht(cell.price)}${cell.mine ? ` (${t('change.current')})` : ''}`}
        className={cx(
          base,
          selected ? 'border-lime-600 bg-lime text-brand-950 shadow-inner' : cell.mine ? 'border-dashed border-brand-700 bg-brand-50 text-brand-900' : 'border-brand-300 bg-white text-brand-900 hover:bg-brand-50',
        )}
      >
        {cell.mine && !selected && <span className="text-xs font-semibold text-brand-700">{t('change.current')}</span>}
        {selected && <Check className="size-4" strokeWidth={3.5} aria-hidden />}
        <span className="font-display text-lg font-bold">{cell.price.toLocaleString(f.tag)}</span>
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
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-900">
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
