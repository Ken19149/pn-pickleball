/**
 * Tickets ("play later", SPEC §6): a paid booking can be turned into its court-hours,
 * to be used for any free time later, by its owner or by a friend it was given to.
 *
 * - Turning into a ticket frees the courts at once; the booking becomes status "ticket".
 * - A ticket is worth the THB that was paid. Using k of its hours credits
 *   ticketCredit() — a dearer time costs the difference, a cheaper one gives no money back.
 * - Hours are taken from the ticket only when the new booking is confirmed (payments.ts
 *   finalizeTx). While a held booking uses a ticket it cannot be given away.
 */
import { randomBytes, randomInt } from 'node:crypto'
import { ticketCredit, type TicketDto, type TicketGiftDto, type TicketStatus } from '@pnpb/shared'
import type { Ticket } from '../generated/prisma/client.ts'
import { prisma } from '../db.ts'
import { env } from '../env.ts'
import { audit } from './audit.ts'
import { bookingHours, getRules, hourPrices, ticketBlocked } from './booking.ts'
import { ApiError } from './errors.ts'
import { cancelPayment } from './payments.ts'
import { getSetting } from './settings.ts'

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const newCode = () => 'TK-' + Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
/** Opened inside LINE (LIFF) when possible, so the friend is signed in automatically. */
async function giftUrl(token: string) {
  const liffId = await getSetting('line.liffId')
  return liffId ? `https://liff.line.me/${liffId}/tickets/gift/${token}` : `${env.PUBLIC_WEB_URL}/tickets/gift/${token}`
}

/** Is a held booking using this ticket right now? */
const inUseWhere = (ticketId: string) => ({ ticketId, status: 'held', holdExpiresAt: { gt: new Date() } })

export async function ticketDto(t: Ticket & { sourceBooking: { userId: string | null; code: string } }, viewerId: string): Promise<TicketDto> {
  const own = t.sourceBooking.userId === viewerId
  return {
    id: t.id,
    code: t.code,
    status: (t.status === 'active' && t.expiresAt && t.expiresAt <= new Date() ? 'expired' : t.status) as TicketStatus,
    hours: t.hours,
    value: t.value,
    remainingHours: t.remainingHours,
    remainingValue: t.remainingValue,
    expiresAt: t.expiresAt?.toISOString() ?? null,
    createdAt: t.createdAt.toISOString(),
    sourceCode: own ? t.sourceBooking.code : null,
    gifted: !own,
    giftUrl: t.giftToken ? await giftUrl(t.giftToken) : null,
    inUse: (await prisma.booking.count({ where: inUseWhere(t.id) })) > 0,
  }
}

const withSource = { sourceBooking: { select: { userId: true, code: true } } } as const

export async function myTickets(userId: string) {
  const rows = await prisma.ticket.findMany({ where: { ownerId: userId }, include: withSource, orderBy: { createdAt: 'desc' }, take: 100 })
  return Promise.all(rows.map((t) => ticketDto(t, userId)))
}

/** Turn a paid booking into a ticket. The courts become free for others immediately. */
export async function convertToTicket(bookingId: string, userId: string) {
  const now = new Date()
  const rules = await getRules()
  for (let attempt = 0; ; attempt++) {
    try {
      const ticket = await prisma.$transaction(async (tx) => {
        const b = await tx.booking.findUnique({ where: { id: bookingId }, include: { items: { where: { active: true } } } })
        if (!b || b.userId !== userId) throw new ApiError(404, 'NOT_FOUND')
        const why = ticketBlocked(b, b.items, rules, now)
        if (why) throw new ApiError(409, 'TICKET_NOT_ALLOWED', undefined, { reason: why })
        // A change of this booking is waiting for payment: finish or release that first.
        if (await tx.booking.count({ where: { replacesId: b.id, status: 'held' } })) throw new ApiError(409, 'TICKET_NOT_ALLOWED', undefined, { reason: 'changing' })
        const moved = await tx.booking.updateMany({ where: { id: b.id, status: 'confirmed' }, data: { status: 'ticket' } })
        if (!moved.count) throw new ApiError(409, 'INVALID_STATE')
        await tx.bookingItem.updateMany({ where: { bookingId: b.id }, data: { active: false } })
        const hours = bookingHours(b.items)
        return tx.ticket.create({
          data: {
            code: newCode(),
            ownerId: userId,
            sourceBookingId: b.id,
            hours,
            value: b.totalAmount,
            remainingHours: hours,
            remainingValue: b.totalAmount,
            expiresAt: rules.ticketValidDays > 0 ? new Date(now.getTime() + rules.ticketValidDays * 86_400_000) : null,
          },
        })
      })
      await audit({ actorId: userId, action: 'ticket.created', entity: 'Ticket', entityId: ticket.id, after: { code: ticket.code, bookingId, hours: ticket.hours, value: ticket.value } })
      return ticket
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002' && attempt < 3) continue // code collision
      throw err
    }
  }
}

/** Use (or stop using) one of the customer's tickets for a held booking. */
export async function applyTicket(bookingId: string, userId: string, ticketId: string | null) {
  const now = new Date()
  const b = await prisma.booking.findUnique({ where: { id: bookingId }, include: { items: true, payments: { where: { status: 'pending' } } } })
  if (!b || b.userId !== userId) throw new ApiError(404, 'NOT_FOUND')
  if (b.status !== 'held' || (b.holdExpiresAt && b.holdExpiresAt <= now)) throw new ApiError(409, b.status === 'held' ? 'HOLD_EXPIRED' : 'INVALID_STATE')
  if (b.replacesId) throw new ApiError(409, 'TICKET_NOT_ALLOWED', undefined, { reason: 'changing' })
  // The amount changes, so an open QR for the old amount must go.
  for (const p of b.payments) if ((await cancelPayment(p)) === 'succeeded') throw new ApiError(409, 'INVALID_STATE')

  let data = { ticketId: null as string | null, ticketHours: 0, creditAmount: 0, amountDue: b.totalAmount }
  if (ticketId) {
    const t = await prisma.ticket.findUnique({ where: { id: ticketId } })
    if (!t || t.ownerId !== userId) throw new ApiError(404, 'NOT_FOUND')
    if (t.status !== 'active' || t.remainingHours <= 0 || (t.expiresAt && t.expiresAt <= now)) throw new ApiError(409, 'TICKET_UNAVAILABLE')
    const c = ticketCredit(t, hourPrices(b.items))
    data = { ticketId: t.id, ticketHours: c.hours, creditAmount: c.credit, amountDue: b.totalAmount - c.credit }
  }
  const n = await prisma.booking.updateMany({ where: { id: b.id, status: 'held' }, data })
  if (!n.count) throw new ApiError(409, 'INVALID_STATE')
}

/** Create (or return) the "give to a friend" link. */
export async function createGift(ticketId: string, userId: string) {
  const t = await prisma.ticket.findUnique({ where: { id: ticketId } })
  if (!t || t.ownerId !== userId) throw new ApiError(404, 'NOT_FOUND')
  if (t.status !== 'active' || (t.expiresAt && t.expiresAt <= new Date())) throw new ApiError(409, 'TICKET_UNAVAILABLE')
  if (await prisma.booking.count({ where: inUseWhere(t.id) })) throw new ApiError(409, 'TICKET_IN_USE')
  if (t.giftToken) return await giftUrl(t.giftToken)
  const token = randomBytes(18).toString('base64url')
  await prisma.ticket.update({ where: { id: t.id }, data: { giftToken: token, giftCreatedAt: new Date() } })
  await audit({ actorId: userId, action: 'ticket.giftLink', entity: 'Ticket', entityId: t.id, after: { code: t.code } })
  return await giftUrl(token)
}

export async function cancelGift(ticketId: string, userId: string) {
  const n = await prisma.ticket.updateMany({ where: { id: ticketId, ownerId: userId }, data: { giftToken: null, giftCreatedAt: null } })
  if (!n.count) throw new ApiError(404, 'NOT_FOUND')
}

export async function giftInfo(token: string, viewerId: string): Promise<TicketGiftDto> {
  const t = await prisma.ticket.findUnique({ where: { giftToken: token }, include: { owner: { select: { name: true } } } })
  if (!t) throw new ApiError(404, 'GIFT_INVALID')
  return {
    code: t.code,
    hours: t.hours,
    remainingHours: t.remainingHours,
    from: t.owner.name.split(' ')[0] ?? t.owner.name,
    expiresAt: t.expiresAt?.toISOString() ?? null,
    status: (t.status === 'active' && t.expiresAt && t.expiresAt <= new Date() ? 'expired' : t.status) as TicketStatus,
    own: t.ownerId === viewerId,
  }
}

/** Accept a gift link: the ticket (whatever is left of it) moves to the signed-in user. */
export async function claimGift(token: string, userId: string) {
  const now = new Date()
  const t = await prisma.ticket.findUnique({ where: { giftToken: token } })
  if (!t) throw new ApiError(404, 'GIFT_INVALID')
  if (t.ownerId === userId) throw new ApiError(409, 'GIFT_INVALID', undefined, { reason: 'own' })
  if (t.status !== 'active' || (t.expiresAt && t.expiresAt <= now)) throw new ApiError(409, 'TICKET_UNAVAILABLE')
  if (await prisma.booking.count({ where: inUseWhere(t.id) })) throw new ApiError(409, 'TICKET_IN_USE')
  const n = await prisma.ticket.updateMany({
    where: { id: t.id, giftToken: token, ownerId: t.ownerId, status: 'active' },
    data: { ownerId: userId, giftToken: null, giftCreatedAt: null },
  })
  if (!n.count) throw new ApiError(404, 'GIFT_INVALID')
  await audit({ actorId: userId, action: 'ticket.claimed', entity: 'Ticket', entityId: t.id, before: { ownerId: t.ownerId }, after: { ownerId: userId, code: t.code } })
  return t.id
}

/** Worker: mark tickets past their expiry date. */
export async function expireTickets(now = new Date()) {
  const r = await prisma.ticket.updateMany({ where: { status: 'active', expiresAt: { lte: now } }, data: { status: 'expired', giftToken: null } })
  return r.count
}
