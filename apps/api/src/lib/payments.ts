/**
 * PromptPay payments (SPEC §8).
 *
 * A payment is a Stripe PaymentIntent with a PromptPay QR. Stripe tells us it was paid
 * through a webhook; as a fallback the booking page also asks Stripe while it waits.
 * Without Stripe keys, dev/staging use a "fake" provider that a test button can pay.
 *
 * Race rules
 * - Only one pending payment per booking (partial unique index in the migration).
 * - A held booking that has a pending payment is expired only by the worker, which
 *   first cancels the QR at Stripe. If Stripe says it was paid after all, it is confirmed.
 * - Marking paid is idempotent (webhook, page poll and worker may all try).
 */
import { randomUUID } from 'node:crypto'
import Stripe from 'stripe'
import { formatShortId, isPlaceholderEmail } from '@pnpb/shared'
import type { Payment } from '../generated/prisma/client.ts'
import { prisma } from '../db.ts'
import { env } from '../env.ts'
import { audit } from './audit.ts'
import { getRules, isOverlapError } from './booking.ts'
import { ApiError } from './errors.ts'
import { queueBookingNotification, notifyStaffOrphanedPayment } from './notify.ts'
import { handleRefundEvent } from './refunds.ts'
import { getSetting } from './settings.ts'

export type PaymentStatus = 'pending' | 'succeeded' | 'failed' | 'canceled'

type Provider = {
  name: 'stripe' | 'fake'
  testMode: boolean
  createPromptPay(args: { bookingId: string; code: string; amount: number; email: string; idempotencyKey: string }): Promise<{ ref: string; qrData: string }>
  status(ref: string): Promise<PaymentStatus>
  /** Cancel an open QR. Returns the final status (it may have been paid in the meantime). */
  cancel(ref: string): Promise<PaymentStatus>
}

// ------------------------------------------------------------------ providers

let client: { key: string; stripe: Stripe } | null = null
export function stripeFor(key: string): Stripe {
  if (client?.key !== key) client = { key, stripe: new Stripe(key, { maxNetworkRetries: 2, timeout: 20_000, appInfo: { name: 'pnpb' } }) }
  return client.stripe
}

function stripeStatus(pi: Stripe.PaymentIntent): PaymentStatus {
  if (pi.status === 'succeeded') return 'succeeded'
  if (pi.status === 'canceled') return 'canceled'
  // After a failed attempt the intent goes back to waiting for a payment method.
  if (pi.status === 'requires_payment_method' && pi.last_payment_error) return 'failed'
  return 'pending'
}

function stripeProvider(key: string): Provider {
  const stripe = stripeFor(key)
  return {
    name: 'stripe',
    testMode: /^(sk|rk)_test_/.test(key),
    async createPromptPay({ bookingId, code, amount, email, idempotencyKey }) {
      const pi = await stripe.paymentIntents.create(
        {
          amount: amount * 100, // satang
          currency: 'thb',
          allowed_payment_method_types: ['promptpay'],
          payment_method_data: { type: 'promptpay', billing_details: { email } },
          confirm: true,
          description: `PN Pickleball ${code}`,
          metadata: { bookingId, code, env: env.PNPB_ENV },
        },
        { idempotencyKey },
      )
      const qr = pi.next_action?.promptpay_display_qr_code
      if (!qr?.data) throw new Error(`Stripe returned no PromptPay QR (status ${pi.status})`)
      return { ref: pi.id, qrData: qr.data }
    },
    async status(ref) {
      return stripeStatus(await stripe.paymentIntents.retrieve(ref))
    },
    async cancel(ref) {
      try {
        return stripeStatus(await stripe.paymentIntents.cancel(ref))
      } catch {
        // Already succeeded / canceled: ask for the real state.
        return stripeStatus(await stripe.paymentIntents.retrieve(ref))
      }
    },
  }
}

/** Stand-in for dev/staging without Stripe keys: a QR with plain text, paid by a test button. */
const fakeProvider: Provider = {
  name: 'fake',
  testMode: true,
  async createPromptPay({ code, amount }) {
    return { ref: `fake_${randomUUID()}`, qrData: `PN PICKLEBALL TEST PAYMENT ${code} ${amount} THB` }
  },
  async status(ref) {
    const p = await prisma.payment.findUnique({ where: { providerRef: ref } })
    return (p?.status as PaymentStatus | undefined) ?? 'canceled'
  },
  async cancel() {
    return 'canceled'
  },
}

/** The provider for new payments, or null when payments are not possible (production without keys). */
export async function currentProvider(): Promise<Provider | null> {
  const key = await getSetting('stripe.secretKey')
  if (key) return stripeProvider(key)
  return env.PNPB_ENV === 'prod' ? null : fakeProvider
}

/** The provider that created an existing payment. */
async function providerOf(p: Payment): Promise<Provider | null> {
  if (p.provider === 'fake') return fakeProvider
  if (p.provider === 'stripe') {
    const key = await getSetting('stripe.secretKey')
    return key ? stripeProvider(key) : null
  }
  return null
}

// ------------------------------------------------------------------ start

/** Create (or return the open) PromptPay QR for a held booking. */
export async function startPayment(bookingId: string, userId: string) {
  const now = new Date()
  const booking = await prisma.booking.findUnique({ where: { id: bookingId }, include: { user: true, payments: { where: { status: 'pending' } } } })
  if (!booking?.user || booking.userId !== userId) throw new ApiError(404, 'NOT_FOUND')
  if (booking.status === 'expired' || (booking.status === 'held' && booking.holdExpiresAt && booking.holdExpiresAt <= now)) throw new ApiError(409, 'HOLD_EXPIRED')
  if (booking.status !== 'held') throw new ApiError(409, 'INVALID_STATE')
  if (booking.amountDue <= 0) throw new ApiError(409, 'NOTHING_TO_PAY')

  const provider = await currentProvider()
  if (!provider) throw new ApiError(503, 'PAYMENTS_UNAVAILABLE')

  const open = booking.payments[0]
  if (open && open.provider === provider.name && open.qrData && open.amount === booking.amountDue) return open
  if (open) await cancelPayment(open) // keys changed since the QR was made

  const attempts = await prisma.payment.count({ where: { bookingId } })
  const email = isPlaceholderEmail(booking.user.email) ? `no-email+${formatShortId(booking.user.shortId)}@pnpickleballclub.com` : booking.user.email
  let created: { ref: string; qrData: string }
  try {
    created = await provider.createPromptPay({ bookingId, code: booking.code, amount: booking.amountDue, email, idempotencyKey: `pnpb-${env.PNPB_ENV}-${bookingId}-${attempts}` })
  } catch (err) {
    console.error('payments: could not create PromptPay QR', err)
    // Not 502/504: Cloudflare replaces those with its own page and the browser only sees a network error.
    throw new ApiError(503, 'PAYMENT_FAILED')
  }

  try {
    const payment = await prisma.payment.create({
      data: { bookingId, provider: provider.name, providerRef: created.ref, method: 'promptpay', amount: booking.amountDue, status: 'pending', qrData: created.qrData, testMode: provider.testMode },
    })
    // The customer gets the full hold time to pay once the QR is shown.
    if (attempts === 0) {
      const rules = await getRules()
      const until = new Date(now.getTime() + rules.holdMinutes * 60_000)
      await prisma.booking.updateMany({ where: { id: bookingId, status: 'held', holdExpiresAt: { lt: until } }, data: { holdExpiresAt: until } })
    }
    return payment
  } catch (err) {
    // Two taps at once: the other request's QR wins.
    if ((err as { code?: string }).code !== 'P2002') throw err
    await provider.cancel(created.ref).catch(() => {})
    return prisma.payment.findFirstOrThrow({ where: { bookingId, status: 'pending' } })
  }
}

// ------------------------------------------------------------------ outcome

type PaidResult = 'confirmed' | 'already' | 'orphaned'

/** Thrown inside a transaction to undo it: the booking can no longer be confirmed as it is. */
class Abort extends Error {}

/**
 * Record a successful payment and confirm the booking. If the hold had already run out,
 * the courts are taken back when still free; otherwise staff are told ("orphaned").
 */
export async function markPaid(paymentId: string, actorId: string | null = null): Promise<PaidResult> {
  let result: { result: PaidResult; bookingId: string }
  try {
    result = await prisma.$transaction((tx) => confirmTx(tx, paymentId, true))
  } catch (err) {
    if (!isOverlapError(err) && !(err instanceof Abort)) throw err
    // Someone else has those courts now, or the old booking / ticket changed: keep the money on record.
    result = await prisma.$transaction((tx) => confirmTx(tx, paymentId, false))
  }
  if (result.result === 'confirmed') {
    await audit({ actorId, action: 'booking.paid', entity: 'Booking', entityId: result.bookingId, after: { paymentId } })
    await notifyConfirmed(result.bookingId)
  } else if (result.result === 'orphaned') {
    await audit({ actorId, action: 'payment.orphaned', entity: 'Booking', entityId: result.bookingId, after: { paymentId } })
    await notifyStaffOrphanedPayment(result.bookingId).catch((e) => console.error('payments: staff alert failed', e))
  }
  return result.result
}

async function notifyConfirmed(bookingId: string) {
  const b = await prisma.booking.findUnique({ where: { id: bookingId }, select: { replacesId: true } })
  await queueBookingNotification(bookingId, b?.replacesId ? 'booking.changed' : 'booking.confirmed')
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0]

/** Claim the payment, then (if `confirm`) confirm its booking. */
async function confirmTx(tx: Tx, paymentId: string, confirm: boolean) {
  const now = new Date()
  const claimed = await tx.payment.updateMany({ where: { id: paymentId, status: { not: 'succeeded' } }, data: { status: 'succeeded', paidAt: now, qrData: null } })
  const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } })
  if (!claimed.count) return { result: 'already' as const, bookingId: payment.bookingId }
  if (!confirm) return { result: 'orphaned' as const, bookingId: payment.bookingId }
  const result = await finalizeTx(tx, payment.bookingId, { method: payment.method, paid: true, reclaim: true, now })
  return { result, bookingId: payment.bookingId }
}

/**
 * Confirm a held booking (or, with `reclaim`, one whose hold lapsed if its courts are
 * still free). A change moves the old booking aside; a ticket gives up its hours.
 * Throws Abort / an overlap error when that is no longer possible.
 */
async function finalizeTx(tx: Tx, bookingId: string, o: { method: string; paid: boolean; reclaim: boolean; now: Date }): Promise<'confirmed' | 'orphaned'> {
  const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { ticket: true } })
  const lapsed = b.status === 'expired' || (b.status === 'cancelled' && b.cancelReason !== 'staff')
  if (b.status !== 'held' && !(o.reclaim && lapsed)) return 'orphaned'

  if (b.replacesId) {
    const moved = await tx.booking.updateMany({ where: { id: b.replacesId, userId: b.userId, status: 'confirmed' }, data: { status: 'changed' } })
    if (!moved.count) throw new Abort('the booking being changed is no longer confirmed')
    await tx.bookingItem.updateMany({ where: { bookingId: b.replacesId }, data: { active: false } })
  }
  if (b.ticket && b.ticketHours > 0) {
    const t = b.ticket
    if (!b.userId) throw new Abort('walk-ins cannot use tickets')
    if (t.expiresAt && t.expiresAt <= o.now) throw new Abort('ticket expired')
    const used = b.ticketHours === t.remainingHours ? t.remainingValue : Math.round((t.remainingValue * b.ticketHours) / t.remainingHours)
    const left = t.remainingHours - b.ticketHours
    const n = await tx.ticket.updateMany({
      where: { id: t.id, ownerId: b.userId, status: 'active', remainingHours: t.remainingHours },
      data: { remainingHours: left, remainingValue: t.remainingValue - used, status: left === 0 ? 'used' : 'active', ...(left === 0 ? { giftToken: null } : {}) },
    })
    if (!n.count || left < 0) throw new Abort('ticket no longer has these hours')
  }
  // Hold items that overlapped the old booking (or lapsed ones) become active now.
  await tx.bookingItem.updateMany({ where: { bookingId: b.id }, data: { active: true } })

  let receiptNo: number | null = null
  if (o.paid) {
    const [row] = await tx.$queryRaw<{ no: bigint }[]>`SELECT nextval('receipt_no_seq') AS no`
    receiptNo = Number(row!.no)
  }
  await tx.booking.update({
    where: { id: b.id },
    data: { status: 'confirmed', paidAt: o.now, paymentMethod: o.method, receiptNo, holdExpiresAt: null, cancelledAt: null, cancelledById: null, cancelReason: null },
  })
  return 'confirmed'
}

/**
 * Confirm a held booking that costs nothing more: a change to an equal or cheaper time,
 * or hours fully covered by a ticket.
 */
export async function confirmWithoutPayment(bookingId: string, userId: string) {
  const now = new Date()
  const b = await prisma.booking.findUnique({ where: { id: bookingId }, include: { payments: { where: { status: 'pending' } } } })
  if (!b || b.userId !== userId) throw new ApiError(404, 'NOT_FOUND')
  if (b.status === 'expired' || (b.status === 'held' && b.holdExpiresAt && b.holdExpiresAt <= now)) throw new ApiError(409, 'HOLD_EXPIRED')
  if (b.status !== 'held') throw new ApiError(409, 'INVALID_STATE')
  if (b.amountDue > 0) throw new ApiError(409, 'PAYMENT_REQUIRED')
  for (const p of b.payments) await cancelPayment(p)
  try {
    const r = await prisma.$transaction((tx) => finalizeTx(tx, b.id, { method: b.ticketId ? 'ticket' : 'credit', paid: false, reclaim: false, now }))
    if (r !== 'confirmed') throw new ApiError(409, 'INVALID_STATE')
  } catch (err) {
    if (err instanceof Abort) throw new ApiError(409, b.ticketId ? 'TICKET_UNAVAILABLE' : 'CHANGE_NOT_ALLOWED')
    if (isOverlapError(err)) throw new ApiError(409, 'SLOT_TAKEN')
    throw err
  }
  await audit({ actorId: userId, action: b.replacesId ? 'booking.changed' : 'booking.ticketUsed', entity: 'Booking', entityId: b.id, after: { code: b.code, replacesId: b.replacesId, ticketId: b.ticketId, hours: b.ticketHours } })
  await notifyConfirmed(b.id)
}

/** Ask the provider how a pending payment is doing and act on the answer. */
export async function syncPayment(p: Payment): Promise<PaymentStatus> {
  const provider = await providerOf(p)
  if (!provider || p.status !== 'pending') return p.status as PaymentStatus
  const status = await provider.status(p.providerRef!)
  await settle(p, status)
  return status
}

async function settle(p: Payment, status: PaymentStatus) {
  if (status === 'succeeded') await markPaid(p.id)
  else if (status === 'failed' || status === 'canceled') await prisma.payment.updateMany({ where: { id: p.id, status: 'pending' }, data: { status, qrData: null, checkedAt: new Date() } })
  else await prisma.payment.update({ where: { id: p.id }, data: { checkedAt: new Date() } })
}

/** Close an open QR (the booking is released or the QR is replaced). */
export async function cancelPayment(p: Payment) {
  const provider = await providerOf(p)
  const status = provider ? await provider.cancel(p.providerRef!) : 'canceled'
  await settle(p, status === 'pending' ? 'canceled' : status)
  return status
}

/** Fallback for a late webhook: the booking page asks at most every 10 s. */
export async function refreshIfDue(bookingId: string) {
  const p = await prisma.payment.findFirst({ where: { bookingId, status: 'pending', provider: 'stripe' } })
  if (!p || (p.checkedAt && Date.now() - p.checkedAt.getTime() < 10_000)) return
  await syncPayment(p).catch((err) => console.error('payments: status check failed', err))
}

/**
 * Worker: holds that ran out while a QR was open. Cancel the QR first, so the money
 * can never arrive after the courts were given away. 30 s grace for in-flight webhooks.
 */
export async function expireHoldsWithPayments(now = new Date()) {
  const due = await prisma.booking.findMany({
    where: { status: 'held', holdExpiresAt: { lte: new Date(now.getTime() - 30_000) }, payments: { some: { status: 'pending' } } },
    include: { payments: { where: { status: 'pending' } } },
  })
  let expired = 0
  for (const b of due) {
    try {
      let paid = false
      for (const p of b.payments) if ((await cancelPayment(p)) === 'succeeded') paid = true
      if (paid) continue
      await prisma.$transaction([
        prisma.booking.updateMany({ where: { id: b.id, status: 'held' }, data: { status: 'expired' } }),
        prisma.bookingItem.updateMany({ where: { bookingId: b.id, booking: { status: 'expired' } }, data: { active: false } }),
      ])
      expired++
    } catch (err) {
      console.error(`payments: could not expire ${b.code}`, err)
    }
  }
  return expired
}

// ------------------------------------------------------------------ webhook

/** Stripe → POST /api/webhooks/stripe. Returns the HTTP status to answer with. */
export async function handleStripeWebhook(rawBody: string, signature: string | undefined): Promise<number> {
  const [key, secret] = await Promise.all([getSetting('stripe.secretKey'), getSetting('stripe.webhookSecret')])
  if (!key || !secret || !signature) return 400
  let event: Stripe.Event
  try {
    event = await stripeFor(key).webhooks.constructEventAsync(rawBody, signature, secret)
  } catch {
    return 400
  }
  // A refund waits for the customer's bank account (Stripe emails them), then succeeds or fails.
  if (event.type === 'refund.updated' || event.type === 'refund.failed') {
    await handleRefundEvent(event.data.object as Stripe.Refund)
    return 200
  }
  if (!event.type.startsWith('payment_intent.')) return 200
  const pi = event.data.object as Stripe.PaymentIntent
  const p = await prisma.payment.findUnique({ where: { providerRef: pi.id } })
  if (!p) return 200 // not ours (e.g. another environment on the same Stripe account)
  if (event.type === 'payment_intent.succeeded') await markPaid(p.id)
  else if (event.type === 'payment_intent.payment_failed' || event.type === 'payment_intent.canceled') await settle(p, stripeStatus(pi) === 'pending' ? 'failed' : stripeStatus(pi))
  return 200
}
