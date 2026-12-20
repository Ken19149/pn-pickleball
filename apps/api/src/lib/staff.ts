/**
 * The counter (SPEC §12 Staff): the day's bookings, check-in / no-show, and walk-ins
 * paid in cash or by bank transfer. Times follow the club's Bangkok day.
 */
import {
  SLOT_MINUTES,
  addDays,
  weekdayOf,
  bkkToday,
  can,
  formatReceiptNo,
  formatShortId,
  fromInstant,
  toInstant,
  type Attendance,
  type CounterTotals,
  type Role,
  STAFF_BOOK_DAYS_AHEAD,
  type SlotSelection,
  type StaffBookingPayment,
  type StaffDay,
  type StaffDayBooking,
  type StaffWeek,
  type WeekDay,
  type WalkinMethod,
  type Ymd,
} from '@pnpb/shared'
import type { User } from '../generated/prisma/client.ts'
import { prisma } from '../db.ts'
import { activeCourts, dayAvailability, expireHolds, isOverlapError, isUnpaid, mergeHours, newCode, type PricedHour } from './booking.ts'
import { queueBookingNotification } from './notify.ts'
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
        unpaid: isUnpaid({ status: b.status, paidAt: b.paidAt, amountDue: b.amountDue }),
        note: b.note,
        attendance: i.attendance as Attendance | null,
        customer: b.user ? { name: b.user.name, phone: b.user.phone, shortId: formatShortId(b.user.shortId) } : { name: b.guestName, phone: b.guestPhone, shortId: null },
        canVoid: mayVoid(b, actor, now),
      }
    }),
  }
}

/** Seven days from `from`: for each open hour, which courts are booked or blocked. One read for the whole week. */
export async function staffWeek(from: Ymd, now = new Date()): Promise<StaffWeek> {
  await expireHolds(now)
  const dates = Array.from({ length: 7 }, (_, i) => addDays(from, i))
  const start = toInstant(from, 0), end = toInstant(addDays(from, 7), 0)
  const [courts, weekly, overrides, blocks, items] = await Promise.all([
    activeCourts(),
    prisma.weeklyHours.findMany(),
    prisma.dateOverride.findMany({ where: { date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${dates[6]}T00:00:00Z`) } } }),
    prisma.courtBlock.findMany({ where: { startsAt: { lt: end }, endsAt: { gt: start } } }),
    prisma.bookingItem.findMany({
      where: { active: true, startsAt: { lt: end }, endsAt: { gt: start } },
      select: { courtId: true, startsAt: true, endsAt: true, booking: { select: { id: true, status: true, paidAt: true, amountDue: true } } },
    }),
  ])
  const hoursOf = (date: Ymd) => {
    const o = overrides.find((x) => x.date.toISOString().slice(0, 10) === date)
    const h = o ?? weekly.find((w) => w.weekday === weekdayOf(date))
    return !h || ('closed' in h && h.closed) || h.openMinute == null || h.closeMinute == null ? null : { open: h.openMinute, close: h.closeMinute }
  }
  const days = dates.map((date): WeekDay => {
    const h = hoursOf(date)
    const day: WeekDay = { date, open: !!h, openMinute: h?.open ?? null, closeMinute: h?.close ?? null, hours: [], bookedHours: 0, openHours: 0, unpaid: 0 }
    if (!h) return day
    const unpaid = new Set<string>()
    for (let m = h.open; m + SLOT_MINUTES <= h.close; m += SLOT_MINUTES) {
      const s = toInstant(date, m), e = toInstant(date, m + SLOT_MINUTES)
      const booked: number[] = [], blocked: number[] = []
      for (const c of courts) {
        const item = items.find((i) => i.courtId === c.id && i.startsAt < e && i.endsAt > s)
        if (item) {
          booked.push(c.id)
          if (isUnpaid(item.booking)) unpaid.add(item.booking.id)
        } else if (blocks.some((b) => (b.courtId == null || b.courtId === c.id) && b.startsAt < e && b.endsAt > s)) blocked.push(c.id)
      }
      day.hours.push({ minute: m, booked, blocked })
      day.bookedHours += booked.length
      day.openHours += courts.length - blocked.length
    }
    day.unpaid = unpaid.size
    return day
  })
  return { from, today: bkkToday(now), courts, days }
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

/**
 * Office books for a member (phone call, LINE message): any free hours from now up to a year
 * ahead, no hour limit. Paid now in cash / by transfer, or at the counter when they come.
 * The member gets the usual confirmation by LINE / email.
 */
export async function createStaffBooking(
  actorId: string,
  input: { userId: string; slots: SlotSelection[]; payment: StaffBookingPayment; note?: string },
  now = new Date(),
) {
  const user = await prisma.user.findUnique({ where: { id: input.userId }, select: { id: true, status: true } })
  if (!user || user.status !== 'active') throw new ApiError(404, 'NOT_FOUND')
  const today = bkkToday(now)
  const last = addDays(today, STAFF_BOOK_DAYS_AHEAD)
  const slots = [...new Map(input.slots.map((s) => [`${s.courtId}|${s.date}|${s.minute}`, s])).values()]
  const priced: PricedHour[] = []
  for (const date of [...new Set(slots.map((s) => s.date))].sort()) {
    if (date < today || date > last) throw new ApiError(400, 'DATE_NOT_BOOKABLE')
    const day = await dayAvailability(date, { now })
    for (const s of slots.filter((x) => x.date === date)) {
      const cell = day.slots.find((r) => r.minute === s.minute)?.cells.find((c) => c.courtId === s.courtId)
      if (cell?.state === 'booked') throw new ApiError(409, 'SLOT_TAKEN', undefined, s)
      if (!cell || cell.state !== 'free' || cell.price == null) throw new ApiError(409, 'SLOT_UNAVAILABLE', undefined, s)
      priced.push({ ...s, price: cell.price, basePrice: cell.basePrice!, promotionId: cell.promotionId })
    }
  }
  const items = mergeHours(priced)
  const total = priced.reduce((n, h) => n + h.price, 0)
  const paid = input.payment !== 'later'

  for (let attempt = 0; ; attempt++) {
    try {
      const b = await prisma.$transaction(async (tx) => {
        const receiptNo = paid ? Number((await tx.$queryRaw<{ no: bigint }[]>`SELECT nextval('receipt_no_seq') AS no`)[0]!.no) : null
        return tx.booking.create({
          data: {
            code: newCode(),
            userId: user.id,
            source: 'staff',
            status: 'confirmed',
            createdById: actorId,
            note: input.note || null,
            totalAmount: total,
            amountDue: total,
            ...(paid
              ? {
                  paidAt: now,
                  paymentMethod: input.payment,
                  receiptNo,
                  payments: { create: { provider: 'manual', method: input.payment, amount: total, status: 'succeeded', paidAt: now } },
                }
              : {}),
            items: { create: items },
          },
        })
      })
      await queueBookingNotification(b.id, 'booking.confirmed')
      return b
    } catch (err) {
      if (isOverlapError(err)) throw new ApiError(409, 'SLOT_TAKEN')
      if ((err as { code?: string }).code === 'P2002' && attempt < 3) continue // booking code collision
      throw err
    }
  }
}

/** The member who was to pay at the counter pays: cash or transfer, counted in today's till. */
export async function takePayment(id: string, method: WalkinMethod, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const [b] = await tx.$queryRaw<{ id: string; status: string; paidAt: Date | null; amountDue: number }[]>`SELECT id, status, "paidAt", "amountDue" FROM "Booking" WHERE id = ${id} FOR UPDATE`
    if (!b) throw new ApiError(404, 'NOT_FOUND')
    if (!isUnpaid(b)) throw new ApiError(409, 'INVALID_STATE')
    const [row] = await tx.$queryRaw<{ no: bigint }[]>`SELECT nextval('receipt_no_seq') AS no`
    return tx.booking.update({
      where: { id },
      data: {
        paidAt: now,
        paymentMethod: method,
        receiptNo: Number(row!.no),
        payments: { create: { provider: 'manual', method, amount: b.amountDue, status: 'succeeded', paidAt: now } },
      },
    })
  })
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
