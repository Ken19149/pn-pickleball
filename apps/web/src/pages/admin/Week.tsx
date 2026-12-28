import { useQuery } from '@tanstack/react-query'
import { Link, NavLink, useSearchParams } from 'react-router'
import { addDays, bkkToday, fromInstant, localized, weekdayOf, type StaffWeek, type WeekDay, type Ymd } from '@pnpb/shared'
import { api } from '../../lib/api.ts'
import { errorKey } from '../../lib/errors.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { Alert, Badge, Button, Card, Field, PageTitle, cx } from '../../components/ui.tsx'
import { Loading, timeCol } from '../Book.tsx'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export const mondayOf = (d: Ymd) => addDays(d, -((weekdayOf(d) + 6) % 7))
const dayLink = (date: Ymd) => `/admin/today?date=${date}`

/** Day | Week switch, shown on both schedule pages. */
export function ViewSwitch({ date }: { date: Ymd }) {
  const { t } = useI18n()
  const tab = ({ isActive }: { isActive: boolean }) =>
    cx('rounded-full px-4 py-1.5 font-medium', isActive ? 'bg-brand-700 text-white' : 'text-brand-900 hover:bg-brand-50')
  return (
    <nav aria-label={t('admin.view.label')} className="inline-flex w-fit gap-1 rounded-full border-2 border-brand-200 bg-white p-1">
      <NavLink to={dayLink(date)} className={tab}>{t('admin.view.day')}</NavLink>
      <NavLink to={`/admin/week?from=${mondayOf(date)}`} className={tab}>{t('admin.view.week')}</NavLink>
    </nav>
  )
}

/** Staff: seven days at a glance, how full each hour is. Tap an hour or a day to open the day view. */
export function Week() {
  const { t, locale } = useI18n()
  const f = useFormat()
  const [params, setParams] = useSearchParams()
  const today = bkkToday()
  const from = mondayOf(params.get('from') ?? today)
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'week', from],
    queryFn: () => api<StaffWeek>(`/api/admin/schedule/week?from=${from}`),
    refetchInterval: 60_000,
  })
  const go = (d: Ymd) => setParams({ from: mondayOf(d) }, { replace: true })
  const nowMinute = fromInstant(new Date()).minute

  const open = data?.days.filter((d) => d.open) ?? []
  const first = Math.min(...open.map((d) => d.openMinute!))
  const last = Math.max(...open.map((d) => d.closeMinute!))
  const minutes = open.length ? Array.from({ length: (last - first) / 60 }, (_, i) => first + i * 60) : []
  const courtNames = (data?.courts ?? []).map((c) => localized(c.name, locale)).join(', ')
  const end = addDays(from, 6)
  const rangeText = `${f.date(from, { day: 'numeric', month: 'short' })} – ${f.date(end, { day: 'numeric', month: 'short', year: 'numeric' })}`

  return (
    <div className="flex flex-col gap-4">
      <PageTitle sub={rangeText}>{t('admin.day.title')}</PageTitle>
      <ViewSwitch date={from <= today && today <= end ? today : from} />
      <div className="flex flex-wrap items-end gap-2">
        <Button variant="secondary" onClick={() => go(addDays(from, -7))} aria-label={t('staff.prevWeek')}><ChevronLeft className="size-5" aria-hidden /></Button>
        <Button variant="secondary" onClick={() => go(today)}>{t('staff.thisWeek')}</Button>
        <Button variant="secondary" onClick={() => go(addDays(from, 7))} aria-label={t('staff.nextWeek')}><ChevronRight className="size-5" aria-hidden /></Button>
        <div className="w-48">
          <Field label={t('common.date')} type="date" value={from} onChange={(e) => e.target.value && go(e.target.value)} />
        </div>
      </div>

      {error && <Alert kind="error">{t(errorKey(error))}</Alert>}
      {isLoading || !data ? (
        <Loading />
      ) : !open.length ? (
        <Alert kind="warning">{t('admin.week.allClosed')}</Alert>
      ) : (
        <section>
          <Legend courts={courtNames} />
          <div className="-mx-4 overflow-x-auto overscroll-x-contain">
            <table className="w-full table-fixed border-separate border-spacing-0" style={{ minWidth: `${5 + 7 * 2.75}rem` }}>
              <colgroup>
                <col className="w-[4.25rem]" />
                {data.days.map((d) => <col key={d.date} />)}
                <col className="w-3" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" className={cx(timeCol, 'pb-1 align-bottom text-sm font-semibold text-gray-700')}>{t('book.time')}</th>
                  {data.days.map((d) => (
                    <th key={d.date} scope="col" className="p-[2px] pb-1">
                      <Link
                        to={dayLink(d.date)}
                        aria-label={f.date(d.date, { weekday: 'long', day: 'numeric', month: 'long' })}
                        className={cx(
                          'block rounded-xl px-0.5 py-1.5 text-center font-display leading-tight hover:brightness-110',
                          d.date === today ? 'bg-lime text-brand-950 ring-2 ring-brand-900' : d.open ? 'bg-brand-900 text-white' : 'bg-gray-200 text-gray-800',
                        )}
                      >
                        <span className="block text-xs font-medium">{f.date(d.date, { weekday: 'short' })}</span>
                        <span className="block text-lg font-bold">{f.date(d.date, { day: 'numeric' })}</span>
                      </Link>
                    </th>
                  ))}
                  <td aria-hidden />
                </tr>
              </thead>
              <tbody>
                {minutes.map((m) => (
                  <tr key={m}>
                    <th scope="row" className={cx(timeCol, 'font-display font-semibold text-brand-950')}>{f.time(m)}</th>
                    {data.days.map((d) => (
                      <td key={d.date} className="p-[2px]">
                        <WeekCell day={d} minute={m} courts={data.courts.map((c) => c.id)} past={d.date < today || (d.date === today && m + 60 <= nowMinute)} />
                      </td>
                    ))}
                    <td aria-hidden />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {data && open.length > 0 && (
        <Card title={t('admin.week.byDay')}>
          <ul className="flex flex-col divide-y-2 divide-gray-100">
            {data.days.map((d) => (
              <li key={d.date}>
                <Link to={dayLink(d.date)} className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg py-3 hover:bg-brand-50">
                  <span className="font-semibold">
                    {f.date(d.date, { weekday: 'long', day: 'numeric', month: 'short' })}
                    {d.date === today && <span className="ml-2 font-normal text-brand-700">({t('book.today')})</span>}
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    {!d.open ? (
                      <span className="text-gray-700">{t('admin.week.closed')}</span>
                    ) : (
                      <span className="tabular-nums">
                        {t('admin.week.dayLine', { booked: d.bookedHours, open: d.openHours, pct: `${d.openHours ? Math.round((d.bookedHours / d.openHours) * 100) : 0}%` })}
                      </span>
                    )}
                    {d.unpaid > 0 && <Badge tone="amber">{t('admin.week.notPaid', { n: d.unpaid })}</Badge>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}

function Legend({ courts }: { courts: string }) {
  const { t } = useI18n()
  const swatch = 'inline-block h-2 w-5 rounded-full'
  return (
    <div className="mb-2 flex flex-col gap-1.5 text-sm text-gray-800">
      <p>{t('admin.week.legend', { courts })}</p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-hidden>
        <li className="flex items-center gap-1.5"><span className={cx(swatch, 'bg-brand-700')} />{t('admin.week.booked')}</li>
        <li className="flex items-center gap-1.5"><span className={cx(swatch, 'border border-brand-300 bg-white')} />{t('admin.day.free')}</li>
        <li className="flex items-center gap-1.5"><span className={cx(swatch, 'stripes bg-gray-400')} />{t('admin.day.blocked')}</li>
      </ul>
    </div>
  )
}

function WeekCell({ day, minute, courts, past }: { day: WeekDay; minute: number; courts: number[]; past: boolean }) {
  const { t } = useI18n()
  const f = useFormat()
  const base = 'flex h-12 w-full flex-col items-center justify-center gap-1 rounded-lg border-2 px-1 text-sm leading-none'
  const hour = day.hours.find((h) => h.minute === minute)
  if (!hour) return <div className={cx(base, 'border-gray-100 bg-gray-100 text-gray-500')} title={t('admin.week.closed')}><span aria-hidden>–</span><span className="sr-only">{t('admin.week.closed')}</span></div>
  const n = hour.booked.length
  const available = courts.length - hour.blocked.length
  const full = n > 0 && n >= available
  const label = [
    `${f.date(day.date, { weekday: 'long', day: 'numeric', month: 'long' })} ${f.range(minute, minute + 60)}:`,
    t('admin.week.cellBooked', { booked: n, total: courts.length }),
    hour.blocked.length ? t('admin.week.cellBlocked', { n: hour.blocked.length }) : '',
  ].filter(Boolean).join(' ')
  // One hue, lighter to darker as the hour fills up; past hours in grey.
  const tone = past
    ? 'border-gray-200 bg-gray-50 text-gray-700'
    : full
      ? 'border-brand-700 bg-brand-700 text-white'
      : n / available >= 0.5
        ? 'border-brand-300 bg-brand-200 text-brand-950'
        : n
          ? 'border-brand-200 bg-brand-100 text-brand-950'
          : 'border-brand-200 bg-white text-brand-950'
  const seg = (id: number) =>
    hour.booked.includes(id)
      ? past ? 'bg-gray-500' : full ? 'bg-white' : 'bg-brand-700'
      : hour.blocked.includes(id)
        ? 'stripes bg-gray-400'
        : past ? 'border border-gray-300 bg-white' : 'border border-brand-300 bg-white'
  return (
    <Link
      to={dayLink(day.date)}
      aria-label={label}
      title={label}
      className={cx(base, 'outline-offset-2 hover:ring-2 hover:ring-brand-900', tone)}
    >
      <span aria-hidden className={cx('font-display font-bold tabular-nums', !n && 'invisible')}>
        {full ? t('admin.week.full') : `${n}/${courts.length}`}
      </span>
      <span aria-hidden className="flex w-full max-w-12 gap-0.5">
        {courts.map((id) => <span key={id} className={cx('h-1.5 flex-1 rounded-full', seg(id))} />)}
      </span>
    </Link>
  )
}
