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

      <article className="rounded-2xl border-2 border-line bg-white p-4 text-gray-900 sm:p-5 shadow-sm print:border-0 print:p-0 print:shadow-none" aria-label={t('receipt.title')}>
        {/* Phones: title on top, then the club; wider: club left, title right. */}
        <header className="mb-5 flex flex-col-reverse gap-3 border-b-4 border-lime pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <img src="/brand/logo-192.webp" alt="" className="size-10 shrink-0 sm:size-14" />
            <div className="min-w-0">
              <p className="font-display font-bold leading-tight text-brand-950 sm:text-xl">PN Pickleball Club</p>
              <p className="text-sm text-gray-700 [overflow-wrap:anywhere]">pnpickleballclub.com</p>
            </div>
          </div>
          <h1 className="font-display text-2xl font-bold text-brand-950">{t('receipt.title')}</h1>
        </header>

        <dl className="mb-5 flex flex-col gap-1.5">
          {(
            [
              [t('receipt.no'), <span className="font-bold tabular-nums">{b.receiptNo}</span>],
              [t('receipt.date'), f.dateTime(b.paidAt)],
              [t('receipt.customer'), <>{me.name} <span className="whitespace-nowrap text-gray-700">({me.shortId})</span></>],
              [t('booking.code'), b.code],
              [t('receipt.method'), methodLabel(t, b.paymentMethod)],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex flex-wrap justify-between gap-x-4">
              <dt className="text-gray-700">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="flex justify-between gap-4 border-b-2 border-line pb-2 font-semibold">
          <span>{t('receipt.item')}</span>
          <span>{t('receipt.amount')}</span>
        </div>
        <ul>
          {items.map((i) => (
            <li key={i.id} className="flex items-start justify-between gap-4 border-b border-line py-2">
              <span className="min-w-0">
                <span className="block">{f.date(i.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span>
                <span className="block text-gray-700"><span className="whitespace-nowrap">{f.range(i.startMinute, i.endMinute)}</span> · <span className="whitespace-nowrap">{localized(i.courtName, locale)}</span></span>
              </span>
              <span className="whitespace-nowrap tabular-nums">{f.baht(i.basePrice)}</span>
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-2 pt-2">
          {discount > 0 && (
            <div className="flex items-start justify-between gap-4">
              <span>{t('receipt.discount')}</span>
              <span className="whitespace-nowrap tabular-nums">−{f.baht(discount)}</span>
            </div>
          )}
          {b.creditAmount > 0 && (
            <div className="flex items-start justify-between gap-4">
              <span className="min-w-0">{b.usedTicket ? t('booking.creditTicket', { code: b.usedTicket.code, hours: b.usedTicket.hours }) : t('booking.creditChange', { code: b.replaces?.code ?? '' })}</span>
              <span className="whitespace-nowrap tabular-nums">−{f.baht(Math.min(b.creditAmount, b.totalAmount))}</span>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-4 pt-1 text-lg font-bold">
            <span>{t('booking.paid')}</span>
            <span className="whitespace-nowrap tabular-nums">{f.baht(b.amountDue)}</span>
          </div>
        </div>
      </article>

      <Button full onClick={() => window.print()} className="print:hidden"><Printer className="size-5 shrink-0" aria-hidden /> {t('receipt.print')}</Button>
    </div>
  )
}
