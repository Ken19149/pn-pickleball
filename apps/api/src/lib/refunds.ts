/**
 * Staff cancel a booking and give money back (SPEC §5 Office: "Cancel any booking, issue refunds").
 *
 * Money a customer paid can sit on earlier bookings: a change of date/time carries the
 * value over to the new booking. So the refundable amount of a booking is everything paid
 * on it and on the bookings it replaced, less refunds that did not fail.
 *
 * Ways back:
 * - promptpay: a Stripe refund of the PromptPay payment. Stripe emails the customer (the
 *   address given when they paid) to ask for the bank account they paid from, then pays it.
 *   Without an email that cannot work, so staff pay back by hand instead.
 * - cash / transfer: staff paid it back themselves; only recorded here.
 *
 * Race rules: the booking rows of the chain are locked while the refund is reserved, so two
 * staff pressing "Refund" at once cannot give back more than was paid. A Stripe refund is
 * reserved (pending) first and sent to Stripe after; if Stripe refuses, it is marked failed.
 */
import type Stripe from 'stripe'
import { can, isPlaceholderEmail, type RefundMethod, type RefundStatus, type Role } from '@pnpb/shared'
import { Prisma, type Booking, type Payment, type Refund, type User } from '../generated/prisma/client.ts'
import { prisma } from '../db.ts'
import { env } from '../env.ts'
import { ApiError } from './errors.ts'
import { queueBookingNotification } from './notify.ts'
import { cancelPayment, stripeFor } from './payments.ts'
import { getSetting } from './settings.ts'

type Tx = Prisma.TransactionClient
type Actor = Pick<User, 'id' | 'role'>

/** Statuses that may still get money back (a changed / ticket booking passed its value on). */
const REFUNDABLE_STATUS = ['confirmed', 'cancelled', 'completed', 'no_show']
/** Refunds that count against what was paid. */
const LIVE_REFUND = { not: 'failed' }

/** This booking and the ones it replaced, newest first. */
export async function chainOf(bookingId: string, db: Tx | typeof prisma = prisma): Promise<Booking[]> {
  const chain: Booking[] = []
  let id: string | null = bookingId
  while (id && chain.length < 50) {
    const b: Booking | null = await db.booking.findUnique({ where: { id } })
    if (!b) break
    chain.push(b)
    id = b.replacesId
  }
  return chain
}

export type Money = {
  payments: (Payment & { left: number })[]
  refunds: Refund[]
  paid: number
  refundable: number
  /** Stripe (or test stand-in) payments with something left to refund */
  online: (Payment & { left: number })[]
  refundableOnline: number
}

/** What was paid for a booking (and the bookings it replaced) and what can still go back. */
export async function moneyOf(chainIds: string[], db: Tx | typeof prisma = prisma): Promise<Money> {
  const [payments, refunds] = await Promise.all([
    db.payment.findMany({ where: { bookingId: { in: chainIds }, status: 'succeeded' }, orderBy: { paidAt: 'asc' } }),
    db.refund.findMany({ where: { bookingId: { in: chainIds } }, orderBy: { createdAt: 'desc' } }),
  ])
  const live = refunds.filter((r) => r.status !== 'failed')
  const paid = payments.reduce((n, p) => n + p.amount, 0)
  const refunded = live.reduce((n, r) => n + r.amount, 0)
  const withLeft = payments.map((p) => ({ ...p, left: p.amount - live.filter((r) => r.paymentId === p.id).reduce((n, r) => n + r.amount, 0) }))
  const online = withLeft.filter((p) => (p.provider === 'stripe' || p.provider === 'fake') && p.left > 0)
  const refundable = Math.max(0, paid - refunded)
  return { payments: withLeft, refunds, paid, refundable, online, refundableOnline: Math.min(refundable, online.reduce((n, p) => n + p.left, 0)) }
}

/** Ticket hours (and their value) that go back to the ticket when this booking is cancelled. */
export async function ticketBack(b: Booking, now = new Date()) {
  if (!b.ticketId || b.ticketHours <= 0 || b.status !== 'confirmed') return null
  const t = await prisma.ticket.findUnique({ where: { id: b.ticketId } })
  if (!t || t.status === 'expired' || (t.expiresAt && t.expiresAt <= now)) return null
  // Hours were taken at the ticket's value per hour (see finalizeTx), so that is what goes back.
  const hours = Math.min(b.ticketHours, t.hours - t.remainingHours)
  const value = Math.min(Math.round((t.value * hours) / t.hours), t.value - t.remainingValue)
  return hours > 0 ? { ticket: t, hours, value } : null
}

export const staffMayCancel = (b: Booking) => b.status === 'confirmed' || b.status === 'held'

// ------------------------------------------------------------------ cancel

export type RefundInput = { method: RefundMethod; amount: number; note?: string | null }

/**
 * Cancel a booking for the customer. The courts become free; ticket hours used for it go
 * back to the ticket. With `refund`, money is given back in the same step.
 */
export async function cancelByStaff(bookingId: string, actor: Actor, input: { note: string; refund?: RefundInput | null }, now = new Date()) {
  if (!can(actor.role as Role, 'booking.manage')) throw new ApiError(403, 'FORBIDDEN')
  const b = await prisma.booking.findUnique({ where: { id: bookingId }, include: { payments: { where: { status: 'pending' } } } })
  if (!b) throw new ApiError(404, 'NOT_FOUND')
  if (!staffMayCancel(b)) throw new ApiError(409, 'INVALID_STATE')
  // A QR still open on a held booking is closed first: if it was paid meanwhile, look again.
  for (const p of b.payments) if ((await cancelPayment(p)) === 'succeeded') throw new ApiError(409, 'INVALID_STATE')
  const back = await ticketBack(b, now)

  await prisma.$transaction(async (tx) => {
    const n = await tx.booking.updateMany({
      where: { id: b.id, status: b.status },
      data: { status: 'cancelled', cancelReason: 'staff', cancelNote: input.note, cancelledAt: now, cancelledById: actor.id, holdExpiresAt: null },
    })
    if (!n.count) throw new ApiError(409, 'INVALID_STATE')
    await tx.bookingItem.updateMany({ where: { bookingId: b.id }, data: { active: false } })
    if (back) {
      await tx.ticket.update({
        where: { id: back.ticket.id },
        data: { remainingHours: { increment: back.hours }, remainingValue: { increment: back.value }, status: 'active' },
      })
    }
  })

  let refunds: Refund[] = []
  let refundError: unknown = null
  if (input.refund && input.refund.amount > 0) {
    try {
      refunds = await refundBooking(b.id, actor, input.refund, now)
    } catch (err) {
      // The booking stays cancelled; staff see why the money did not go and can try again.
      refundError = err
    }
  }
  if (b.status === 'confirmed') await queueBookingNotification(b.id, 'booking.cancelled')
  return { booking: b, ticketBack: back && { code: back.ticket.code, hours: back.hours }, refunds, refundError }
}

// ------------------------------------------------------------------ refund

/** Give money back for a booking. Returns the refund rows made (a Stripe refund may be split over payments). */
export async function refundBooking(bookingId: string, actor: Actor, input: RefundInput, now = new Date()): Promise<Refund[]> {
  if (!can(actor.role as Role, 'booking.manage')) throw new ApiError(403, 'FORBIDDEN')
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new ApiError(400, 'VALIDATION')
  const b = await prisma.booking.findUnique({ where: { id: bookingId }, include: { user: true } })
  if (!b) throw new ApiError(404, 'NOT_FOUND')
  if (!REFUNDABLE_STATUS.includes(b.status)) throw new ApiError(409, 'INVALID_STATE')
  const online = input.method === 'promptpay'
  if (online && b.user && isPlaceholderEmail(b.user.email)) throw new ApiError(409, 'REFUND_NO_EMAIL')

  // Reserve under a lock on the chain's booking rows.
  const reserved = await prisma.$transaction(async (tx) => {
    const chain = await chainOf(b.id, tx)
    const ids = chain.map((x) => x.id)
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id IN (${Prisma.join(ids)}) FOR UPDATE`
    const m = await moneyOf(ids, tx)
    if (input.amount > (online ? m.refundableOnline : m.refundable)) throw new ApiError(409, 'REFUND_TOO_MUCH', undefined, { refundable: online ? m.refundableOnline : m.refundable })
    const base = { bookingId: b.id, note: input.note || null, createdById: actor.id }
    if (!online) return [await tx.refund.create({ data: { ...base, provider: 'manual', method: input.method, amount: input.amount, status: 'succeeded', doneAt: now } })]
    // Newest payment first: the money most recently paid goes back first.
    const rows: Refund[] = []
    let left = input.amount
    for (const p of [...m.online].reverse()) {
      if (left <= 0) break
      const amount = Math.min(left, p.left)
      left -= amount
      rows.push(await tx.refund.create({ data: { ...base, paymentId: p.id, provider: p.provider, method: p.provider === 'fake' ? 'test' : 'promptpay', amount, status: 'pending' } }))
    }
    return rows
  })

  // Send to Stripe outside the lock.
  const done: Refund[] = []
  for (const r of reserved) {
    if (r.provider === 'manual') done.push(r)
    else if (r.provider === 'fake') done.push(await prisma.refund.update({ where: { id: r.id }, data: { status: 'succeeded', doneAt: now } }))
    else done.push(await sendStripeRefund(r))
  }
  if (done.some((r) => r.provider === 'stripe' && r.status === 'failed') && !done.some((r) => r.status !== 'failed')) throw new ApiError(409, 'REFUND_FAILED')
  return done
}

async function sendStripeRefund(r: Refund): Promise<Refund> {
  const [key, payment] = await Promise.all([getSetting('stripe.secretKey'), prisma.payment.findUnique({ where: { id: r.paymentId! } })])
  if (!key || !payment?.providerRef) return prisma.refund.update({ where: { id: r.id }, data: { status: 'failed', note: [r.note, 'Stripe is not set up'].filter(Boolean).join(' · ') } })
  try {
    const sr = await stripeFor(key).refunds.create(
      { payment_intent: payment.providerRef, amount: r.amount * 100, reason: 'requested_by_customer', metadata: { refundId: r.id, bookingId: r.bookingId, env: env.PNPB_ENV } },
      { idempotencyKey: `pnpb-refund-${r.id}` },
    )
    const status = refundStatus(sr)
    return prisma.refund.update({ where: { id: r.id }, data: { providerRef: sr.id, status, doneAt: status === 'succeeded' ? new Date() : null } })
  } catch (err) {
    console.error('refunds: Stripe refused the refund', err)
    const msg = err instanceof Error ? err.message : String(err)
    return prisma.refund.update({ where: { id: r.id }, data: { status: 'failed', note: [r.note, `Stripe: ${msg}`.slice(0, 300)].filter(Boolean).join(' · ') } })
  }
}

function refundStatus(sr: Stripe.Refund): RefundStatus {
  if (sr.status === 'succeeded') return 'succeeded'
  if (sr.status === 'failed' || sr.status === 'canceled') return 'failed'
  return 'pending' // pending, requires_action (waiting for the customer's bank account)
}

/** Webhook refund.updated / refund.failed. */
export async function handleRefundEvent(sr: Stripe.Refund) {
  const r = await prisma.refund.findUnique({ where: { providerRef: sr.id } })
  if (!r) return
  const status = refundStatus(sr)
  if (status === r.status) return
  await prisma.refund.update({ where: { id: r.id }, data: { status, doneAt: status === 'succeeded' ? new Date() : null } })
  if (status === 'succeeded') await queueBookingNotification(r.bookingId, 'booking.refunded')
}

/** Notify the customer about a refund made on its own (not as part of a cancellation). */
export async function notifyRefund(bookingId: string, refunds: Refund[]) {
  if (refunds.some((r) => r.status !== 'failed')) await queueBookingNotification(bookingId, 'booking.refunded')
}
