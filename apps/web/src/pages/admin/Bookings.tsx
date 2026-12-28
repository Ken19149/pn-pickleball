import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import {
  ADMIN_BOOKING_VIEWS,
  localized,
  type AdminBookingDetail,
  type AdminBookingRow,
  type AdminBookingView,
  type AuditRow,
  type RefundMethod,
  type RefundStatus,
} from '@pnpb/shared'
import { api } from '../../lib/api.ts'
import { errorKey } from '../../lib/errors.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { queryClient, useMe } from '../../lib/queries.ts'
import { Alert, Badge, Button, Card, Field, PageTitle, cx } from '../../components/ui.tsx'
import { BackLink } from '../../components/BackLink.tsx'
import { Sheet } from '../../components/Sheet.tsx'
import { Items, StatusBadge, methodLabel } from '../Bookings.tsx'
import { AuditList } from './Audit.tsx'
import { Banknote, CircleX, HandCoins, Landmark, Phone, Plus, QrCode, Ticket } from 'lucide-react'

type ListData = { total: number; page: number; pageSize: number; rows: AdminBookingRow[] }

const chip = (on: boolean) => cx('min-h-11 rounded-full border-2 px-4 font-medium', on ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-300 bg-white')

/** Office / admin: find any booking (code, receipt, name, phone, member no.). */
export function AdminBookings() {
  const { t } = useI18n()
  const { data: me } = useMe()
  const [params, setParams] = useSearchParams()
  const view = (ADMIN_BOOKING_VIEWS as readonly string[]).includes(params.get('view') ?? '') ? (params.get('view') as AdminBookingView) : 'upcoming'
  const q = params.get('q') ?? ''
  const date = params.get('date') ?? ''
  const page = Math.max(1, Number(params.get('page')) || 1)
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries({ page: '', ...patch })) v ? next.set(k, v) : next.delete(k)
    setParams(next, { replace: true })
  }
  const { data, isFetching, error } = useQuery({
    queryKey: ['admin', 'bookings', view, q, date, page],
    queryFn: () => api<ListData>(`/api/admin/bookings?view=${view}&q=${encodeURIComponent(q)}&date=${date}&page=${page}`),
    placeholderData: (prev) => prev,
  })
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <div>
      <PageTitle>{t('admin.nav.bookings')}</PageTitle>
      {me?.permissions.includes('customer.edit') && (
        <Link to="/admin/bookings/new" className="mb-4 inline-flex min-h-12 items-center gap-2 rounded-xl bg-brand-700 px-5 font-semibold text-white hover:bg-brand-800">
          <Plus className="size-5" aria-hidden /> {t('staffBook.title')}
        </Link>
      )}
      <div className="mb-4 flex flex-col gap-3">
        <Field label={t('admin.bookings.search')} hint={t('admin.bookings.searchHint')} type="search" value={q} onChange={(e) => set({ q: e.target.value })} />
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('admin.bookings.show')}>
          {ADMIN_BOOKING_VIEWS.map((v) => (
            <button key={v} type="button" aria-pressed={view === v} className={chip(view === v)} onClick={() => set({ view: v === 'upcoming' ? '' : v })}>
              {t(`admin.bookings.view.${v}`)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('admin.bookings.onDate')} type="date" value={date} onChange={(e) => set({ date: e.target.value })} className="w-auto" />
          {date && <Button variant="secondary" onClick={() => set({ date: '' })}>{t('admin.bookings.anyDate')}</Button>}
        </div>
      </div>
      {error && <Alert kind="error">{t(errorKey(error))}</Alert>}
      <p className="mb-2 text-gray-700" aria-live="polite">{isFetching && !data ? t('common.loading') : t('admin.bookings.count', { n: data?.total ?? 0 })}</p>
      {data && <BookingRows rows={data.rows} />}
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between gap-2">
          <Button variant="secondary" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}>{t('common.previous')}</Button>
          <span>{t('common.pageOf', { page, pages })}</span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => set({ page: String(page + 1) })}>{t('common.next')}</Button>
        </div>
      )}
    </div>
  )
}

export function BookingRows({ rows }: { rows: AdminBookingRow[] }) {
  const { t, locale } = useI18n()
  const f = useFormat()
  if (!rows.length) return <p className="rounded-xl bg-white p-4 text-gray-700">{t('admin.bookings.none')}</p>
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((b) => {
        const first = b.items[0]
        const more = b.items.length - 1
        return (
          <li key={b.id}>
            <Link to={`/admin/bookings/${b.id}`} className="block rounded-xl border-2 border-line bg-white p-3 hover:border-brand-400">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-bold">{b.code}</span>
                <StatusBadge status={b.status} />
                {b.source === 'walkin' && <Badge>{t('staff.walkin')}</Badge>}
                {b.refunded > 0 && <Badge tone="amber">{t('admin.bookings.refundedBadge', { amount: f.baht(b.refunded) })}</Badge>}
                <span className="ml-auto font-semibold">{f.baht(b.totalAmount)}</span>
              </div>
              {first && (
                <div className="mt-1">
                  <span className="font-semibold">{f.date(first.date)}</span> · {f.range(first.startMinute, first.endMinute)} · {localized(first.courtName, locale)}
                  {more > 0 && <span className="text-gray-700"> {t('admin.bookings.more', { n: more })}</span>}
                </div>
              )}
              <div className="mt-1 text-gray-800">
                {[b.customer.name || t('staff.walkin'), b.customer.shortId, b.customer.phone].filter(Boolean).join(' · ')}
              </div>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

/** Bookings of one member (on their page in Members). */
export function MemberBookings({ userId }: { userId: string }) {
  const { t } = useI18n()
  const { data } = useQuery({
    queryKey: ['admin', 'bookings', 'member', userId],
    queryFn: () => api<ListData>(`/api/admin/bookings?view=all&userId=${userId}`),
  })
  if (!data) return null
  return (
    <Card title={t('admin.nav.bookings')}>
      <BookingRows rows={data.rows} />
      {data.total > data.rows.length && <p className="mt-2 text-gray-700">{t('admin.bookings.newestOnly', { n: data.rows.length, total: data.total })}</p>}
    </Card>
  )
}

const REFUND_TONE: Record<RefundStatus, 'green' | 'amber' | 'red'> = { succeeded: 'green', pending: 'amber', failed: 'red' }

export function AdminBookingDetailPage() {
  const { id } = useParams()
  const { t, locale } = useI18n()
  const f = useFormat()
  const { data: me } = useMe()
  const key = ['admin', 'booking', id]
  const { data: d, error } = useQuery({ queryKey: key, queryFn: () => api<AdminBookingDetail>(`/api/admin/bookings/${id}`) })
  const audit = useQuery({
    queryKey: ['admin', 'audit', id],
    queryFn: () => api<{ rows: AuditRow[] }>(`/api/admin/audit?entityId=${id}`),
    enabled: !!me?.permissions.includes('audit.view'),
  })
  const [sheet, setSheet] = useState<'cancel' | 'refund' | 'ticket' | null>(null)
  const [msg, setMsg] = useState<{ kind: 'success' | 'warning'; text: string } | null>(null)

  if (error) return <Alert kind="error">{t(errorKey(error))}</Alert>
  if (!d || !me) return <p>{t('common.loading')}</p>
  const b = d.booking
  const c = d.row.customer
  const done = async (next: AdminBookingDetail & { refundError?: string }, text: string) => {
    queryClient.setQueryData(key, next)
    await queryClient.invalidateQueries({ queryKey: ['admin'] })
    setSheet(null)
    setMsg(next.refundError ? { kind: 'warning', text: `${text} ${t('admin.bookings.refundNotSent', { reason: t(errorKey({ code: next.refundError })) })}` } : { kind: 'success', text })
  }

  return (
    <div className="flex flex-col gap-5">
      <BackLink to="/admin/bookings">{t('admin.nav.bookings')}</BackLink>
      <PageTitle sub={<span className="flex flex-wrap items-center gap-2"><StatusBadge status={b.status} />{b.source === 'walkin' && <Badge>{t('staff.walkin')}</Badge>}</span>}>
        <span className="font-mono">{b.code}</span>
      </PageTitle>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      {b.status === 'cancelled' && (d.cancelNote || d.cancelledBy) && (
        <Alert kind="warning">
          {t('admin.bookings.cancelledBy', { name: d.cancelledBy ?? '—', at: d.cancelledAt ? f.dateTime(d.cancelledAt) : '—' })}
          {d.cancelNote && <span className="mt-1 block">{t('admin.bookings.reason')}: {d.cancelNote}</span>}
        </Alert>
      )}
      {b.status === 'ticket' && d.cancelledBy && (
        <Alert kind="info">
          {t('admin.bookings.ticketBy', { ticket: b.ticket?.code ?? '', name: d.cancelledBy, at: d.cancelledAt ? f.dateTime(d.cancelledAt) : '—' })}
          {d.cancelNote && <span className="mt-1 block">{t('admin.bookings.reason')}: {d.cancelNote}</span>}
        </Alert>
      )}

      <Card title={t('admin.bookings.customer')}>
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            {c.id && me.permissions.includes('customer.view') ? (
              <Link to={`/admin/users/${c.id}`} className="font-semibold text-brand-700 underline underline-offset-4">{c.name}</Link>
            ) : (
              <span className="font-semibold">{c.name || t('staff.walkin')}</span>
            )}
            {c.shortId && <span className="font-mono text-sm text-gray-700">{c.shortId}</span>}
          </div>
          {d.customerEmail && <span className="break-all text-gray-800">{d.customerEmail}</span>}
          {c.phone && (
            <a href={`tel:${c.phone}`} className="mt-1 flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-brand-300 px-4 font-semibold text-brand-700 sm:self-start"><Phone className="size-5" aria-hidden /> {c.phone}</a>
          )}
        </div>
      </Card>

      <Card title={t('admin.bookings.courts')}>
        {b.items.length ? <Items b={b} /> : <p className="text-gray-700">—</p>}
        <dl className="mt-3 flex flex-col gap-1 border-t-2 border-line pt-3">
          <Row k={t('admin.bookings.price')} v={f.baht(b.totalAmount)} strong={b.creditAmount === 0} />
          {b.creditAmount > 0 && (
            <>
              <Row k={b.usedTicket ? t('admin.bookings.fromTicket', { code: b.usedTicket.code }) : t('admin.bookings.fromEarlier', { code: b.replaces?.code ?? '' })} v={`− ${f.baht(Math.min(b.creditAmount, b.totalAmount))}`} />
              <Row k={t('admin.bookings.charged')} v={f.baht(b.amountDue)} strong />
            </>
          )}
          {b.receiptNo && <Row k={t('receipt.no')} v={b.receiptNo} />}
          {b.status === 'confirmed' && !b.paidAt && b.amountDue > 0 && <Row k={t('booking.toPayAtCounter')} v={f.baht(b.amountDue)} strong />}
          {d.createdBy && <Row k={t('admin.bookings.recordedBy')} v={d.createdBy} />}
          {d.note && <Row k={t('common.note')} v={d.note} />}
          <Row k={t('admin.bookings.made')} v={f.dateTime(b.createdAt)} />
        </dl>
      </Card>

      <Card title={t('admin.bookings.money')}>
        {d.payments.length ? (
          <ul className="flex flex-col gap-2">
            {d.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span>
                  {methodLabel(t, p.method)}
                  {p.testMode && <Badge tone="amber">TEST</Badge>}
                  <span className="text-gray-700"> · {p.paidAt ? f.dateTime(p.paidAt) : '—'}{p.bookingCode !== b.code && ` · ${t('admin.bookings.paidOn', { code: p.bookingCode })}`}</span>
                </span>
                <span className="font-semibold">{f.baht(p.amount)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-gray-700">{t('admin.bookings.noPayments')}</p>
        )}
        {d.refunds.length > 0 && (
          <>
            <h3 className="mt-4 mb-2 font-semibold">{t('admin.bookings.refunds')}</h3>
            <ul className="flex flex-col gap-2">
              {d.refunds.map((r) => (
                <li key={r.id} className="rounded-xl bg-brand-50 px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      {refundMethodLabel(t, r.method)} <Badge tone={REFUND_TONE[r.status]}>{t(`admin.refund.status.${r.status}`)}</Badge>
                    </span>
                    <span className="font-semibold">− {f.baht(r.amount)}</span>
                  </div>
                  <div className="text-sm text-gray-700">{[f.dateTime(r.createdAt), r.by, r.note].filter(Boolean).join(' · ')}</div>
                  {r.status === 'pending' && r.provider === 'stripe' && <div className="text-sm text-gray-800">{t('admin.refund.waitingBank')}</div>}
                </li>
              ))}
            </ul>
          </>
        )}
        {d.refundable > 0 && <p className="mt-3 font-medium">{t('admin.bookings.refundable', { amount: f.baht(d.refundable) })}</p>}
      </Card>

      {(d.canCancel || d.canRefund || d.canTicket) && (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {d.canTicket && (
            <Button variant="secondary" onClick={() => { setMsg(null); setSheet('ticket') }}><Ticket className="size-5" aria-hidden /> {t('admin.bookings.ticket')}</Button>
          )}
          {d.canRefund && (
            <Button variant="secondary" onClick={() => { setMsg(null); setSheet('refund') }}><HandCoins className="size-5" aria-hidden /> {t('admin.refund.give')}</Button>
          )}
          {d.canCancel && (
            <Button variant="danger" onClick={() => { setMsg(null); setSheet('cancel') }}><CircleX className="size-5" aria-hidden /> {t('admin.bookings.cancel')}</Button>
          )}
        </div>
      )}

      {audit.data && audit.data.rows.length > 0 && <Card title={t('admin.nav.audit')}><AuditList rows={audit.data.rows} /></Card>}

      {sheet === 'cancel' && (
        <CancelSheet d={d} onClose={() => setSheet(null)} onDone={(next) => done(next, t('admin.bookings.cancelledDone', { code: b.code }))} label={`${b.code} · ${b.items[0] ? `${f.date(b.items[0].date)} ${f.range(b.items[0].startMinute, b.items[0].endMinute)} · ${localized(b.items[0].courtName, locale)}` : ''}`} />
      )}
      {sheet === 'ticket' && (
        <TicketSheet d={d} onClose={() => setSheet(null)} onDone={(next) => done(next, t('admin.bookings.ticketDone', { code: b.code, ticket: next.booking.ticket?.code ?? '' }))} label={`${b.code} · ${b.items[0] ? `${f.date(b.items[0].date)} ${f.range(b.items[0].startMinute, b.items[0].endMinute)} · ${localized(b.items[0].courtName, locale)}` : ''}`} />
      )}
      {sheet === 'refund' && <RefundSheet d={d} onClose={() => setSheet(null)} onDone={(next) => done(next, t('admin.refund.done'))} />}
    </div>
  )
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4">
      <dt className="text-gray-700">{k}</dt>
      <dd className={cx('[overflow-wrap:anywhere]', strong ? 'font-bold' : 'font-medium')}>{v}</dd>
    </div>
  )
}

export function refundMethodLabel(t: ReturnType<typeof useI18n>['t'], m: string) {
  return m === 'promptpay' ? t('admin.refund.viaStripe') : methodLabel(t, m)
}

type RefundChoice = { method: RefundMethod | 'none' | null; amount: string }

/** How much and which way the money goes back. */
function RefundFields({ d, value, onChange, allowNone }: { d: AdminBookingDetail; value: RefundChoice; onChange: (v: RefundChoice) => void; allowNone?: boolean }) {
  const { t } = useI18n()
  const f = useFormat()
  const onlineOk = d.refundableOnline > 0 && !d.onlineNeedsEmail
  const max = value.method === 'promptpay' ? d.refundableOnline : d.refundable
  const options = [
    ...(allowNone ? [['none', CircleX, t('admin.refund.none')] as const] : []),
    ['promptpay', QrCode, t('admin.refund.viaStripe')] as const,
    ['cash', Banknote, t('pay.method.cash')] as const,
    ['transfer', Landmark, t('pay.method.transfer')] as const,
  ]
  return (
    <div className="flex flex-col gap-3">
      <fieldset>
        <legend className="mb-1 font-medium">{allowNone ? t('admin.refund.question', { amount: f.baht(d.refundable) }) : t('admin.refund.how')}</legend>
        <div className="grid grid-cols-2 gap-2">
          {options.map(([m, Icon, label]) => {
            const disabled = m === 'promptpay' && !onlineOk
            return (
              <label
                key={m}
                className={cx(
                  'flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl border-2 px-2 py-2 text-center font-semibold has-focus-visible:ring-4 has-focus-visible:ring-brand-500/40',
                  disabled ? 'cursor-not-allowed border-gray-300 bg-gray-100 text-gray-600' : 'cursor-pointer',
                  !disabled && (value.method === m ? 'border-lime-600 bg-lime text-brand-950' : 'border-brand-300 bg-white'),
                )}
              >
                <input
                  type="radio"
                  name="refund-method"
                  value={m}
                  disabled={disabled}
                  checked={value.method === m}
                  onChange={() => onChange({ method: m, amount: m === 'none' ? '' : String(m === 'promptpay' ? d.refundableOnline : d.refundable) })}
                  className="sr-only"
                />
                <Icon className="size-6" aria-hidden /> {label}
              </label>
            )
          })}
        </div>
      </fieldset>
      {value.method === 'promptpay' && <p className="text-sm text-gray-800">{t('admin.refund.stripeHelp')}</p>}
      {d.refundableOnline > 0 && d.onlineNeedsEmail && <p className="text-sm text-gray-800">{t('admin.refund.noEmail')}</p>}
      {(value.method === 'cash' || value.method === 'transfer') && <p className="text-sm text-gray-800">{t('admin.refund.byHandHelp')}</p>}
      {value.method && value.method !== 'none' && (
        <Field
          label={t('admin.refund.amount')}
          hint={t('admin.refund.max', { amount: f.baht(max) })}
          type="number"
          inputMode="numeric"
          min={1}
          max={max}
          step={1}
          required
          value={value.amount}
          onChange={(e) => onChange({ ...value, amount: e.target.value })}
        />
      )}
    </div>
  )
}

function useSubmit() {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(t(errorKey(err)))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, setError, run }
}

function TextArea({ label, hint, value, onChange, required }: { label: string; hint?: string; value: string; onChange: (v: string) => void; required?: boolean }) {
  return (
    <label className="block">
      <span className="mb-1 block font-medium">{label}</span>
      <textarea
        value={value}
        required={required}
        maxLength={500}
        rows={3}
        onChange={(e) => onChange(e.target.value)}
        className="block w-full rounded-xl border-2 border-brand-300 bg-white px-3.5 py-2.5 text-base outline-none hover:border-brand-400 focus:border-brand-700 focus:ring-2 focus:ring-brand-500/30"
      />
      {hint && <span className="mt-1 block text-sm text-gray-700">{hint}</span>}
    </label>
  )
}

const refundPayload = (r: RefundChoice) => (r.method && r.method !== 'none' ? { method: r.method, amount: Number(r.amount) } : null)

function CancelSheet({ d, label, onClose, onDone }: { d: AdminBookingDetail; label: string; onClose: () => void; onDone: (next: AdminBookingDetail & { refundError?: string }) => void }) {
  const { t } = useI18n()
  const [note, setNote] = useState('')
  const [refund, setRefund] = useState<RefundChoice>({ method: null, amount: '' })
  const s = useSubmit()
  const paid = d.refundable > 0
  return (
    <Sheet title={t('admin.bookings.cancelTitle')} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (paid && !refund.method) return s.setError(t('admin.refund.choose'))
          void s.run(async () => onDone(await api(`/api/admin/bookings/${d.booking.id}/cancel`, { method: 'POST', json: { note, refund: refundPayload(refund) } })))
        }}
      >
        <p className="rounded-xl bg-brand-50 px-4 py-3 font-medium">{label}</p>
        <TextArea label={t('admin.bookings.reason')} hint={t('admin.bookings.reasonHint')} value={note} onChange={setNote} required />
        {d.ticketHoursBack > 0 && <Alert kind="info">{t('admin.bookings.ticketBack', { n: d.ticketHoursBack, code: d.booking.usedTicket?.code ?? '' })}</Alert>}
        {paid && <RefundFields d={d} value={refund} onChange={(v) => { setRefund(v); s.setError(null) }} allowNone />}
        <p className="text-sm text-gray-800">{d.row.customer.id ? t('admin.bookings.cancelEffect') : t('admin.bookings.cancelEffectWalkin')}</p>
        {s.error && <Alert kind="error">{s.error}</Alert>}
        <Button type="submit" variant="danger" full loading={s.busy}>{t('admin.bookings.cancelConfirm')}</Button>
      </form>
    </Sheet>
  )
}

/** The club cannot give the courts (e.g. maintenance): the booking becomes a ticket, no money back. */
function TicketSheet({ d, label, onClose, onDone }: { d: AdminBookingDetail; label: string; onClose: () => void; onDone: (next: AdminBookingDetail) => void }) {
  const { t } = useI18n()
  const f = useFormat()
  const [note, setNote] = useState('')
  const s = useSubmit()
  const hours = d.booking.items.reduce((n, i) => n + Math.round(((i.endMinute === 0 ? 1440 : i.endMinute) - i.startMinute) / 60), 0)
  return (
    <Sheet title={t('admin.bookings.ticketTitle')} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void s.run(async () => onDone(await api(`/api/admin/bookings/${d.booking.id}/ticket`, { method: 'POST', json: { note } })))
        }}
      >
        <p className="rounded-xl bg-brand-50 px-4 py-3 font-medium">{label}</p>
        <TextArea label={t('admin.bookings.reason')} hint={t('admin.bookings.ticketReasonHint')} value={note} onChange={setNote} required />
        <p className="text-sm text-gray-800">{t('admin.bookings.ticketEffect', { hours: String(hours), amount: f.baht(d.booking.totalAmount) })}</p>
        {s.error && <Alert kind="error">{s.error}</Alert>}
        <Button type="submit" full loading={s.busy}><Ticket className="size-5" aria-hidden /> {t('admin.bookings.ticket')}</Button>
      </form>
    </Sheet>
  )
}

function RefundSheet({ d, onClose, onDone }: { d: AdminBookingDetail; onClose: () => void; onDone: (next: AdminBookingDetail) => void }) {
  const { t } = useI18n()
  const [refund, setRefund] = useState<RefundChoice>({ method: null, amount: '' })
  const [note, setNote] = useState('')
  const s = useSubmit()
  return (
    <Sheet title={t('admin.refund.give')} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          const r = refundPayload(refund)
          if (!r) return s.setError(t('admin.refund.choose'))
          void s.run(async () => onDone(await api(`/api/admin/bookings/${d.booking.id}/refund`, { method: 'POST', json: { ...r, note: note || null } })))
        }}
      >
        <RefundFields d={d} value={refund} onChange={(v) => { setRefund(v); s.setError(null) }} />
        <Field label={t('admin.refund.note')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        {s.error && <Alert kind="error">{s.error}</Alert>}
        <Button type="submit" variant="accent" full loading={s.busy}>{t('admin.refund.confirm')}</Button>
      </form>
    </Sheet>
  )
}
