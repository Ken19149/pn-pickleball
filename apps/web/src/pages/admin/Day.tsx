import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { addDays, bkkToday, localized, type DayAvailability } from '@pnpb/shared'
import { api } from '../../lib/api.ts'
import { errorKey } from '../../lib/errors.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { Alert, Badge, Button, Card, Field, PageTitle, cx } from '../../components/ui.tsx'
import { Loading } from '../Book.tsx'
import { ChevronLeft, ChevronRight } from 'lucide-react'

type DayBooking = {
  itemId: string
  bookingId: string
  code: string
  status: string
  source: string
  courtId: number
  startMinute: number
  endMinute: number
  price: number
  customer: { name: string; phone: string | null; shortId: string }
}
type StaffDay = DayAvailability & { bookings: DayBooking[] }

/** Staff: one day, all courts, who booked what. */
export function Day() {
  const { t, locale } = useI18n()
  const f = useFormat()
  const [params, setParams] = useSearchParams()
  const date = params.get('date') ?? bkkToday()
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'day', date],
    queryFn: () => api<StaffDay>(`/api/admin/schedule/day?date=${date}`),
    refetchInterval: 30_000,
  })
  const go = (d: string) => setParams({ date: d }, { replace: true })
  const at = (courtId: number, minute: number) => data?.bookings.find((b) => b.courtId === courtId && b.startMinute <= minute && minute < b.endMinute)

  return (
    <div className="flex flex-col gap-4">
      <PageTitle sub={f.date(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}>{t('admin.day.title')}</PageTitle>
      <div className="flex flex-wrap items-end gap-2">
        <Button variant="secondary" onClick={() => go(addDays(date, -1))} aria-label="previous day"><ChevronLeft className="size-5" aria-hidden /></Button>
        <Button variant="secondary" onClick={() => go(bkkToday())}>{t('book.today')}</Button>
        <Button variant="secondary" onClick={() => go(addDays(date, 1))} aria-label="next day"><ChevronRight className="size-5" aria-hidden /></Button>
        <div className="w-48">
          <Field label={t('common.date')} type="date" value={date} onChange={(e) => e.target.value && go(e.target.value)} />
        </div>
      </div>

      {error && <Alert kind="error">{t(errorKey(error))}</Alert>}
      {isLoading || !data ? (
        <Loading />
      ) : !data.open ? (
        <Alert kind="warning">{t('book.closedDay')}</Alert>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-1">
            <thead>
              <tr>
                <th className="w-16 text-left text-sm">{t('book.time')}</th>
                {data.courts.map((c) => (
                  <th key={c.id} className="min-w-24 rounded-lg bg-brand-900 px-1 py-2 text-white">{localized(c.name, locale)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.slots.map((row) => (
                <tr key={row.minute}>
                  <th scope="row" className="text-left font-display font-semibold">{f.time(row.minute)}</th>
                  {row.cells.map((cell) => {
                    const b = at(cell.courtId, row.minute)
                    return (
                      <td
                        key={cell.courtId}
                        className={cx(
                          'h-14 max-w-32 rounded-lg border-2 px-1.5 py-1 align-top text-sm',
                          b ? (b.status === 'held' ? 'border-amber-300 bg-amber-50' : 'border-brand-300 bg-brand-100') : cell.state === 'blocked' ? 'stripes border-gray-300 bg-gray-200' : 'border-line bg-white text-gray-500',
                        )}
                      >
                        {b ? (
                          <>
                            <div className="truncate font-semibold text-gray-900">{b.customer.name}</div>
                            <div className="font-mono text-xs text-gray-700">{b.code}{b.status === 'held' ? ` · ${t('admin.day.held')}` : ''}</div>
                          </>
                        ) : cell.state === 'blocked' ? t('admin.day.blocked') : t('admin.day.free')}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && (
        <Card title={data.bookings.length ? t('admin.day.bookings', { n: data.bookings.length }) : t('admin.day.noBookings')}>
          <ul className="flex flex-col divide-y-2 divide-gray-100">
            {[...data.bookings].sort((a, b) => a.startMinute - b.startMinute || a.courtId - b.courtId).map((b) => (
              <li key={b.itemId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-semibold">{f.range(b.startMinute, b.endMinute)}</span> · {localized(data.courts.find((c) => c.id === b.courtId)?.name, locale)} ·{' '}
                  {b.customer.name} <span className="font-mono text-sm text-gray-700">({b.customer.shortId})</span>
                  {b.customer.phone && (
                    <a href={`tel:${b.customer.phone}`} className="ml-2 font-medium text-brand-700 underline underline-offset-4">{b.customer.phone}</a>
                  )}
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-mono">{b.code}</span>
                  <Badge tone={b.status === 'confirmed' ? 'green' : 'amber'}>{t(`booking.status.${b.status}` as 'booking.status.held')}</Badge>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-gray-700">{t('admin.day.walkinSoon')}</p>
        </Card>
      )}
    </div>
  )
}
