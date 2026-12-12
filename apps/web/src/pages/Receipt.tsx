import { useParams } from 'react-router'
import { localized } from '@pnpb/shared'
import { useBooking } from '../lib/booking.ts'
import { errorKey } from '../lib/errors.ts'
import { useFormat, useI18n } from '../lib/i18n.tsx'
import { useMe } from '../lib/queries.ts'
import { Alert, Button } from '../components/ui.tsx'
import { Loading } from './Book.tsx'
import { RequireLogin, methodLabel } from './Bookings.tsx'
import { Printer } from 'lucide-react'
import { BackLink } from '../components/BackLink.tsx'

/** Printable receipt (SPEC §9). No VAT: the club is not VAT-registered. */
export function Receipt() {
  return (
    <RequireLogin>
      <ReceiptInner />
    </RequireLogin>
  )
}

function ReceiptInner() {
  const { t, locale } = useI18n()
  const f = useFormat()
  const { id = '' } = useParams()
  const { data: me } = useMe()
  const { data: b, isLoading, error } = useBooking(id)
  if (isLoading) return <Loading />
  if (error || !b || !me) return <Alert kind="error">{t(errorKey(error))}</Alert>
  if (!b.receiptNo || !b.paidAt) return <Alert kind="warning">{t('receipt.notPaid')}</Alert>
  const discount = b.baseAmount - b.totalAmount
  const items = [...b.items].sort((x, y) => x.date.localeCompare(y.date) || x.startMinute - y.startMinute)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-3 print:hidden">
        <BackLink to={`/bookings/${b.id}`}>{b.code}</BackLink>
      </div>

      <article className="rounded-2xl border-2 border-line bg-white p-5 text-gray-900 shadow-sm print:border-0 print:p-0 print:shadow-none" aria-label={t('receipt.title')}>
        <header className="mb-5 flex items-center justify-between gap-3 border-b-4 border-lime pb-4">
          <div className="flex items-center gap-3">
            <img src="/brand/logo-192.webp" alt="" className="size-14" />
            <div>
              <p className="font-display text-xl font-bold text-brand-950">PN Pickleball Club</p>
              <p className="text-sm text-gray-700">pnpickleballclub.com</p>
            </div>
          </div>
          <h1 className="font-display text-2xl font-bold text-brand-950">{t('receipt.title')}</h1>
        </header>

        <dl className="mb-5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-gray-700">{t('receipt.no')}</dt>
          <dd className="font-mono font-bold">{b.receiptNo}</dd>
          <dt className="text-gray-700">{t('receipt.date')}</dt>
          <dd>{f.dateTime(b.paidAt)}</dd>
          <dt className="text-gray-700">{t('receipt.customer')}</dt>
          <dd>
            {me.name} <span className="font-mono text-gray-700">({me.shortId})</span>
          </dd>
          <dt className="text-gray-700">{t('booking.code')}</dt>
          <dd className="font-mono">{b.code}</dd>
          <dt className="text-gray-700">{t('receipt.method')}</dt>
          <dd>{methodLabel(t, b.paymentMethod)}</dd>
        </dl>

        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b-2 border-line">
              <th className="py-2 font-semibold">{t('receipt.item')}</th>
              <th className="py-2 text-right font-semibold">{t('receipt.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="border-b border-line align-top">
                <td className="py-2 pr-2">
                  {f.date(i.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} · {f.range(i.startMinute, i.endMinute)} · {localized(i.courtName, locale)}
                </td>
                <td className="whitespace-nowrap py-2 text-right tabular-nums">{f.baht(i.basePrice)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {discount > 0 && (
              <tr>
                <td className="pt-2">{t('receipt.discount')}</td>
                <td className="whitespace-nowrap pt-2 text-right tabular-nums">−{f.baht(discount)}</td>
              </tr>
            )}
            {b.creditAmount > 0 && (
              <tr>
                <td className="pt-2">{b.usedTicket ? t('booking.creditTicket', { code: b.usedTicket.code, hours: b.usedTicket.hours }) : t('booking.creditChange', { code: b.replaces?.code ?? '' })}</td>
                <td className="whitespace-nowrap pt-2 text-right tabular-nums">−{f.baht(Math.min(b.creditAmount, b.totalAmount))}</td>
              </tr>
            )}
            <tr className="text-lg font-bold">
              <td className="pt-3">{t('booking.paid')}</td>
              <td className="whitespace-nowrap pt-3 text-right tabular-nums">{f.baht(b.amountDue)}</td>
            </tr>
          </tfoot>
        </table>
      </article>

      <Button full onClick={() => window.print()} className="print:hidden"><Printer className="size-5 shrink-0" aria-hidden /> {t('receipt.print')}</Button>
    </div>
  )
}
