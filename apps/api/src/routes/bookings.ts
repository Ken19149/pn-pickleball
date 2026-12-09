import { Hono } from 'hono'
import { z } from 'zod'
import { isYmd } from '@pnpb/shared'
import { prisma } from '../db.ts'
import { env } from '../env.ts'
import { audit } from '../lib/audit.ts'
import { bookingDto, bookingInclude, createHold, expireHolds, getRules } from '../lib/booking.ts'
import { ApiError, readBody } from '../lib/errors.ts'
import { cancelPayment, markPaid, refreshIfDue, startPayment } from '../lib/payments.ts'
import { requestInfo } from '../lib/request-info.ts'
import { currentUser, requirePermission, requireUser, type AppEnv } from '../middleware.ts'

const slots = z.object({
  slots: z
    .array(
      z.object({
        courtId: z.number().int().positive(),
        date: z.string().refine(isYmd),
        minute: z.number().int().min(0).max(1439),
      }),
    )
    .min(1)
    .max(300),
})

async function ownBooking(userId: string, id: string) {
  const b = await prisma.booking.findUnique({ where: { id }, include: bookingInclude })
  if (!b || b.userId !== userId) throw new ApiError(404, 'NOT_FOUND')
  return b
}

/** The signed-in customer's own bookings (mounted at /api/me/bookings). */
export const bookingRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .use(requirePermission('booking.own'))

  .get('/', async (c) => {
    const user = currentUser(c)
    await expireHolds()
    const [rows, rules] = await Promise.all([
      prisma.booking.findMany({
        where: { userId: user.id, NOT: { status: 'cancelled', cancelReason: 'replaced' } },
        include: bookingInclude,
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      getRules(),
    ])
    return c.json(await Promise.all(rows.map((b) => bookingDto(b, rules))))
  })

  .get('/:id', async (c) => {
    const user = currentUser(c)
    await expireHolds()
    const b = await ownBooking(user.id, c.req.param('id'))
    if (b.status === 'held' && b.payments.length) {
      await refreshIfDue(b.id) // in case Stripe's webhook is late
      return c.json(await bookingDto(await ownBooking(user.id, b.id)))
    }
    return c.json(await bookingDto(b))
  })

  /** Show a PromptPay QR for a held booking (the same one again if it is still open). */
  .post('/:id/pay', async (c) => {
    const user = currentUser(c)
    await startPayment(c.req.param('id'), user.id)
    return c.json(await bookingDto(await ownBooking(user.id, c.req.param('id'))))
  })

  /** Hold the selected hours for a few minutes while the customer pays. */
  .post('/', async (c) => {
    const user = currentUser(c)
    const { slots: selection } = await readBody(c, slots)
    const b = await createHold(user.id, selection)
    const full = await prisma.booking.findUniqueOrThrow({ where: { id: b.id }, include: bookingInclude })
    return c.json(await bookingDto(full), 201)
  })

  /** Release an unpaid hold. Paid bookings cannot be cancelled (SPEC §6: no refunds). */
  .delete('/:id', async (c) => {
    const user = currentUser(c)
    const b = await ownBooking(user.id, c.req.param('id'))
    if (b.status !== 'held') throw new ApiError(409, 'INVALID_STATE')
    // Close the QR first: if it was paid in the meantime, the booking is confirmed instead.
    for (const p of b.payments) if ((await cancelPayment(p)) === 'succeeded') throw new ApiError(409, 'INVALID_STATE')
    await prisma.$transaction([
      prisma.booking.update({ where: { id: b.id }, data: { status: 'cancelled', cancelledAt: new Date(), cancelledById: user.id, cancelReason: 'released' } }),
      prisma.bookingItem.updateMany({ where: { bookingId: b.id }, data: { active: false } }),
    ])
    return c.json({ ok: true })
  })

  /** Dev/staging without Stripe keys: "pay" the test QR. */
  .post('/:id/test-pay', async (c) => {
    if (env.PNPB_ENV === 'prod') throw new ApiError(403, 'NOT_IN_PROD')
    const user = currentUser(c)
    const b = await ownBooking(user.id, c.req.param('id'))
    const p = b.payments.find((x) => x.provider === 'fake' && x.status === 'pending')
    if (!p) throw new ApiError(409, b.status === 'expired' ? 'HOLD_EXPIRED' : 'INVALID_STATE')
    if (b.holdExpiresAt && b.holdExpiresAt <= new Date()) throw new ApiError(409, 'HOLD_EXPIRED')
    await markPaid(p.id, user.id)
    await audit({ actorId: user.id, action: 'booking.testPay', entity: 'Booking', entityId: b.id, after: { code: b.code, total: b.totalAmount }, ip: requestInfo(c.req.raw.headers).ip })
    return c.json(await bookingDto(await ownBooking(user.id, b.id)))
  })
