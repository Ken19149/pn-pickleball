/**
 * The counter (SPEC §12 Staff): the day's bookings, check-in / no-show, and walk-ins
 * paid in cash or by bank transfer. Times follow the club's Bangkok day.
 */
import {
  SLOT_MINUTES,
  addDays,
  bkkToday,
  can,
  formatReceiptNo,
  formatShortId,
  fromInstant,
  toInstant,
  type Attendance,
  type CounterTotals,
  type Role,
  type SlotSelection,
  type StaffDay,
  type StaffDayBooking,
  type WalkinMethod,
  type Ymd,
} from '@pnpb/shared'
import type { User } from '../generated/prisma/client.ts'
import { prisma } from '../db.ts'
import { dayAvailability, isOverlapError, mergeHours, newCode, type PricedHour } from './booking.ts'
import { ApiError } from './errors.ts'

/** How long the person who recorded a walk-in may undo it; office and admin always can. */
const VOID_MINUTES = 15

type Actor = Pick<User, 'id' | 'role'>

const mayVoid = (b: { source: string; status: string; createdById: string | null; createdAt: Date }, actor: Actor, now: Date) =>
  b.source === 'walkin' &&
  b.status === 'confirmed' &&
  (can(actor.role as Role, 'booking.manage') || (b.createdById === actor.id && now.getTime() - b.createdAt.getTime() <= VOID_MINUTES * 60_000))

async function counterTotals(date: Ymd): Promise<CounterTotals> {
  const day = { gte: toInstant(date, 0), lt: toInstant(addDays(date, 1), 0) }
  const [rows, back] = await Promise.all([
    prisma.payment.findMany({ where: { provider: 'manual', status: 'succeeded', paidAt: day }, select: { method: true, amount: true } }),
    // Money paid back by hand that day came out of the same till / account.
    prisma.refund.findMany({ where: { provider: 'manual', status: 'succeeded', doneAt: day }, select: { method: true, amount: true } }),
  ])
  const sum = (method: WalkinMethod) =>
    rows.filter((r) => r.method === method).reduce((n, r) => n + r.amount, 0) - back.filter((r) => r.method === method).reduce((n, r) => n + r.amount, 0)
  return { cash: sum('cash'), transfer: sum('transfer'), count: rows.length }
}

export async function staffDay(date: Ymd, actor: Actor, now = new Date()): Promise<StaffDay> {
  const [{ bookings, ...day }, counter] = await Promise.all([dayAvailability(date, { forStaff: true, now }), counterTotals(date)])
  const items = [...new Map(bookings.map((b) => [b.item.id, b.item])).values()]
  return {
    ...day,
    counter,
    bookings: items.map((i): StaffDayBooking => {
      const b = i.booking
      const start = fromInstant(i.startsAt).minute
      return {
        itemId: i.id,
        bookingId: b.id,
        code: b.code,
        status: b.status,
        source: b.source,
        courtId: i.courtId,
        startMinute: start,
        endMinute: start + Math.round((i.endsAt.getTime() - i.startsAt.getTime()) / 60_000),
        total: b.totalAmount,
        paymentMethod: b.paymentMethod,
        receiptNo: b.receiptNo == null ? null : formatReceiptNo(b.receiptNo),
        note: b.note,
        attendance: i.attendance as Attendance | null,
        customer: b.user ? { name: b.user.name, phone: b.user.phone, shortId: formatShortId(b.user.shortId) } : { name: b.guestName, phone: b.guestPhone, shortId: null },
        canVoid: mayVoid(b, actor, now),
      }
    }),
  }
}

type WalkinInput = { slots: SlotSelection[]; method: WalkinMethod; name?: string; phone?: string; note?: string }

/** Book free hours today for someone at the counter. Paid at once, so it is confirmed at once. */
export async function createWalkin(actorId: string, input: WalkinInput, now = new Date()) {
  const today = bkkToday(now)
  const slots = [...new Map(input.slots.map((s) => [`${s.courtId}|${s.minute}`, s])).values()]
  if (slots.some((s) => s.date !== today)) throw new ApiError(400, 'DATE_NOT_BOOKABLE')
  const day = await dayAvailability(today, { now })
  const priced = slots.map((s): PricedHour => {
    const cell = day.slots.find((r) => r.minute === s.minute)?.cells.find((c) => c.courtId === s.courtId)
    if (cell?.state === 'booked') throw new ApiError(409, 'SLOT_TAKEN', undefined, s)
    const running = cell?.state === 'past' && toInstant(today, s.minute + SLOT_MINUTES) > now
    if (!cell || (cell.state !== 'free' && !running) || cell.price == null) throw new ApiError(409, 'SLOT_UNAVAILABLE', undefined, s)
    return { ...s, price: cell.price, basePrice: cell.basePrice!, promotionId: cell.promotionId }
  })
  const total = priced.reduce((n, h) => n + h.price, 0)
  // Someone at the counter for an hour that runs now or starts within the hour is already here.
  const here = toInstant(today, Math.min(...slots.map((s) => s.minute))).getTime() - now.getTime() <= 3_600_000
  const items = mergeHours(priced).map((i) => ({ ...i, ...(here ? { attendance: 'here', attendanceAt: now, attendanceById: actorId } : {}) }))

  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const [row] = await tx.$queryRaw<{ no: bigint }[]>`SELECT nextval('receipt_no_seq') AS no`
        return tx.booking.create({
          data: {
            code: newCode(),
            source: 'walkin',
            status: 'confirmed',
            createdById: actorId,
            guestName: input.name || null,
            guestPhone: input.phone || null,
            note: input.note || null,
            totalAmount: total,
            amountDue: total,
            paidAt: now,
            paymentMethod: input.method,
            receiptNo: Number(row!.no),
            items: { create: items },
            payments: { create: { provider: 'manual', method: input.method, amount: total, status: 'succeeded', paidAt: now } },
          },
        })
      })
    } catch (err) {
      if (isOverlapError(err)) throw new ApiError(409, 'SLOT_TAKEN')
      if ((err as { code?: string }).code === 'P2002' && attempt < 3) continue // booking code collision
      throw err
    }
  }
}

export async function voidWalkin(id: string, actor: Actor, now = new Date()) {
  const b = await prisma.booking.findUnique({ where: { id } })
  if (!b || b.source !== 'walkin') throw new ApiError(404, 'NOT_FOUND')
  if (b.status !== 'confirmed') throw new ApiError(409, 'INVALID_STATE')
  if (!mayVoid(b, actor, now)) throw new ApiError(403, 'FORBIDDEN')
  await prisma.$transaction(async (tx) => {
    const n = await tx.booking.updateMany({ where: { id, status: 'confirmed' }, data: { status: 'cancelled', cancelledAt: now, cancelledById: actor.id, cancelReason: 'staff' } })
    if (!n.count) throw new ApiError(409, 'INVALID_STATE')
    await tx.bookingItem.updateMany({ where: { bookingId: id }, data: { active: false } })
    await tx.payment.updateMany({ where: { bookingId: id, status: 'succeeded' }, data: { status: 'canceled' } })
  })
  return b
}

/** Mark everything a booking has on one date. Not for future days; "did not come" only once play should have started. */
export async function setAttendance(id: string, date: Ymd, attendance: Attendance | null, actorId: string, now = new Date()) {
  const b = await prisma.booking.findUnique({ where: { id }, include: { items: { where: { active: true }, orderBy: { startsAt: 'asc' } } } })
  const items = b?.items.filter((i) => fromInstant(i.startsAt).ymd === date) ?? []
  if (!b || !items.length) throw new ApiError(404, 'NOT_FOUND')
  if (b.status !== 'confirmed' || date > bkkToday(now)) throw new ApiError(409, 'INVALID_STATE')
  if (attendance === 'no_show' && items[0]!.startsAt > now) throw new ApiError(409, 'INVALID_STATE')
  await prisma.bookingItem.updateMany({
    where: { id: { in: items.map((i) => i.id) } },
    data: { attendance, attendanceAt: attendance ? now : null, attendanceById: attendance ? actorId : null },
  })
  return { id: b.id, code: b.code, before: items[0]!.attendance }
}
