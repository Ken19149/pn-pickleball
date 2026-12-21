import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import type { DashboardDto, DashboardMoney } from '@pnpb/shared'
import { api } from '../../lib/api.ts'
import { errorKey } from '../../lib/errors.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { Alert, Card, PageTitle } from '../../components/ui.tsx'
import { ColumnChart } from '../../components/ColumnChart.tsx'
import { BarList } from '../../components/BarList.tsx'
import { AlertTriangle, ChevronRight, Phone } from 'lucide-react'

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0)

/** Office / admin: how the club is doing (SPEC §12 Admin → Dashboard). */
export function Dashboard() {
  const { t } = useI18n()
  const f = useFormat()
  const { data: d, error, isFetching } = useQuery({ queryKey: ['admin', 'dashboard'], queryFn: () => api<DashboardDto>('/api/admin/dashboard'), refetchInterval: 5 * 60_000 })
  if (error) return <Alert kind="error">{t(errorKey(error))}</Alert>
  if (!d) return <p>{t('common.loading')}</p>
  const today = d.days[0]!
  const a = d.attention
  const issues = a.paidNotConfirmed.length + a.refundsWaiting + a.refundsFailed + a.messagesFailed
  const hasTest = d.money.month.test > 0 || d.money.lastMonth.test > 0

  return (
    <div className={isFetching ? 'flex flex-col gap-5 opacity-90' : 'flex flex-col gap-5'}>
      <PageTitle sub={f.date(d.today, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}>{t('admin.nav.dashboard')}</PageTitle>

      {issues > 0 && (
        <section aria-labelledby="attention" className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
          <h2 id="attention" className="mb-2 flex items-center gap-2 text-lg font-bold text-amber-950"><AlertTriangle className="size-5" aria-hidden /> {t('dash.attention')}</h2>
          <ul className="flex flex-col gap-2">
            {a.paidNotConfirmed.map((b) => (
              <li key={b.bookingId}>
                <Link to={`/admin/bookings/${b.bookingId}`} className="font-medium text-amber-950 underline underline-offset-4">{t('dash.paidNotConfirmed', { code: b.code, amount: f.baht(b.amount) })}</Link>
              </li>
            ))}
            {a.refundsWaiting > 0 && <li><Link to="/admin/bookings?view=cancelled" className="text-amber-950 underline underline-offset-4">{t('dash.refundsWaiting', { n: a.refundsWaiting })}</Link></li>}
            {a.refundsFailed > 0 && <li><Link to="/admin/bookings?view=cancelled" className="font-medium text-amber-950 underline underline-offset-4">{t('dash.refundsFailed', { n: a.refundsFailed })}</Link></li>}
            {a.messagesFailed > 0 && <li><Link to="/admin/integrations" className="text-amber-950 underline underline-offset-4">{t('dash.messagesFailed', { n: a.messagesFailed })}</Link></li>}
          </ul>
        </section>
      )}

      {/* Today */}
      <Card title={t('dash.today')}>
        {today.open ? (
          <>
            <p className="font-sans text-5xl font-semibold text-brand-950">{pct(today.bookedHours, today.openHours)}%</p>
            <p className="mt-1 text-gray-800">{t('dash.booked', { booked: today.bookedHours, open: today.openHours })}</p>
          </>
        ) : (
          <p className="text-2xl font-semibold">{t('common.closed')}</p>
        )}
        <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Tile label={t('dash.bookings')} value={d.todayCounts.bookings} />
          <Tile label={t('staff.here')} value={d.todayCounts.here} />
          <Tile label={t('staff.no_show')} value={d.todayCounts.noShow} />
          <Tile label={t('dash.notMarked')} value={d.todayCounts.notMarked} />
        </dl>
        <Link to="/admin/today" className="mt-3 inline-flex items-center gap-1 font-medium text-brand-700 underline underline-offset-4">{t('admin.nav.today')} <ChevronRight className="size-4" aria-hidden /></Link>
      </Card>

      {/* Money */}
      <section aria-labelledby="money" className="flex flex-col gap-2">
        <h2 id="money" className="text-xl font-bold">{t('dash.money')}</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <MoneyCard title={t('dash.thisWeek')} m={d.money.week} before={d.money.lastWeek} beforeLabel={t('dash.lastWeek')} />
          <MoneyCard title={t('dash.thisMonth')} m={d.money.month} before={d.money.lastMonth} beforeLabel={t('dash.lastMonth')} />
        </div>
        {hasTest && <p className="text-sm text-gray-700">{t('dash.testNote', { amount: f.baht(d.money.month.test) })}</p>}
      </section>

      <Card title={t('dash.next7')}>
        <p className="mb-3 text-sm text-gray-700">{t('dash.next7Help')}</p>
        <BarList
          max={100}
          tableHead={[t('common.date'), t('dash.bookedCol')]}
          showTable={t('dash.showTable')}
          bars={d.days.map((x) => {
            const p = pct(x.bookedHours, x.openHours)
            return {
              key: x.date,
              label: f.date(x.date, { weekday: 'short', day: 'numeric' }),
              value: x.open ? p : 0,
              valueLabel: `${p}%`,
              empty: x.open ? undefined : t('common.closed'),
              tip: [`${p}%`, t('dash.booked', { booked: x.bookedHours, open: x.openHours }), ...(x.walkinHours ? [t('dash.walkinHours', { n: x.walkinHours })] : [])],
            }
          })}
        />
      </Card>

      <Card title={t('dash.daily')}>
        {d.daily.every((x) => x.net === 0) ? (
          <p className="text-gray-700">{t('dash.noMoney')}</p>
        ) : (
        <ColumnChart
          format={(n) => n.toLocaleString(f.tag)}
          tableHead={[t('common.date'), t('dash.netCol')]}
          showTable={t('dash.showTable')}
          edgeLabels={[f.date(d.daily[0]!.date, { day: 'numeric', month: 'short' }), f.date(d.daily[d.daily.length - 1]!.date, { day: 'numeric', month: 'short' })]}
          columns={d.daily.map((x) => {
            const max = Math.max(...d.daily.map((y) => y.net))
            return {
              key: x.date,
              name: f.date(x.date, { weekday: 'short', day: 'numeric', month: 'short' }),
              value: Math.max(0, x.net),
              capLabel: max > 0 && x.net === max,
              tip: [f.baht(x.net), f.date(x.date, { weekday: 'short', day: 'numeric', month: 'short' })],
            }
          })}
        />
        )}
      </Card>

      <Card title={t('dash.hours')}>
        <p className="mb-3 text-sm text-gray-700">{t('dash.hoursHelp')}</p>
        {d.hours.length ? (
          <BarList
            tableHead={[t('book.time'), t('dash.hoursCol')]}
            showTable={t('dash.showTable')}
            bars={d.hours.map((x) => {
              const max = Math.max(...d.hours.map((y) => y.bookedHours))
              return {
                key: String(x.minute),
                label: f.time(x.minute),
                value: x.bookedHours,
                // Only the busiest hour carries its number; the rest are in the tooltip and table.
                valueLabel: max > 0 && x.bookedHours === max ? t('common.hours', { n: x.bookedHours }) : undefined,
                tip: [t('common.hours', { n: x.bookedHours }), f.range(x.minute, x.minute + 60)],
              }
            })}
          />
        ) : (
          <p className="text-gray-700">{t('common.none')}</p>
        )}
      </Card>

      <Card title={t('dash.risk')}>
        <p className="mb-3 text-sm text-gray-700">{t('dash.riskHelp')}</p>
        {d.risk.length ? (
          <ul className="flex flex-col gap-2">
            {d.risk.map((r) => (
              <li key={r.bookingId} className="rounded-xl border-2 border-line p-3">
                <Link to={`/admin/bookings/${r.bookingId}`} className="font-semibold text-brand-700 underline underline-offset-4">{r.customer.name}</Link>
                <span className="ml-2 font-mono text-sm text-gray-700">{r.customer.shortId}</span>
                <div className="mt-1">{f.date(r.date)} · {f.time(r.startMinute)} · <span className="font-mono">{r.code}</span></div>
                <div className="mt-1 font-medium text-red-800">{t('dash.noShows', { n: r.noShows, played: r.played })}</div>
                {r.customer.phone && (
                  <a href={`tel:${r.customer.phone}`} className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-xl border-2 border-brand-300 px-3 font-semibold text-brand-700"><Phone className="size-4" aria-hidden /> {r.customer.phone}</a>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-gray-700">{t('dash.noRisk')}</p>
        )}
      </Card>

      <Card title={t('dash.members')}>
        <dl className="grid grid-cols-2 gap-2">
          <Tile label={t('dash.membersTotal')} value={d.members.total} />
          <Tile label={t('dash.membersNew')} value={d.members.newThisMonth} />
        </dl>
      </Card>
    </div>
  )
}

function Tile({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-xl bg-brand-50 px-3 py-2">
      <dt className="text-sm text-gray-800">{label}</dt>
      <dd className="text-2xl font-semibold text-brand-950">{value}</dd>
    </div>
  )
}

function MoneyCard({ title, m, before, beforeLabel }: { title: string; m: DashboardMoney; before: DashboardMoney; beforeLabel: string }) {
  const { t } = useI18n()
  const f = useFormat()
  const range = `${f.date(m.from, { day: 'numeric', month: 'short' })}–${f.date(m.to, { day: 'numeric', month: 'short' })}`
  return (
    <Card>
      <h3 className="font-bold">{title} <span className="font-normal text-gray-700">· {range}</span></h3>
      <p className="mt-1 text-3xl font-semibold text-brand-950">{f.baht(m.net)}</p>
      <p className="text-sm text-gray-700">{t('dash.paidBookings', { n: m.bookings })}</p>
      <dl className="mt-3 flex flex-col gap-0.5 text-sm">
        {(
          [
            ['PromptPay', m.promptpay],
            [t('pay.method.cash'), m.cash],
            [t('pay.method.transfer'), m.transfer],
            ...(m.refunded ? [[t('admin.bookings.refunds'), -m.refunded] as const] : []),
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="min-w-0 text-gray-800">{k}</dt>
            <dd className="whitespace-nowrap tabular-nums">{v < 0 ? `− ${f.baht(-v)}` : f.baht(v)}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 border-t-2 border-line pt-2 text-sm text-gray-800">{beforeLabel}: <span className="font-semibold">{f.baht(before.net)}</span></p>
    </Card>
  )
}
