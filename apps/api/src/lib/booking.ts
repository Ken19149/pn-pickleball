/**
 * Courts, opening hours, pricing and holds (SPEC §6–7).
 * All times are stored in UTC; the club works in Bangkok time (see @pnpb/shared time.ts).
 */
import { randomInt } from 'node:crypto'
import {
  DEFAULT_BOOKING_RULES,
  SLOT_MINUTES,
  addDays,
  bkkToday,
  formatReceiptNo,
  fromInstant,
  isYmd,
  priceHour,
  toInstant,
  weekdayOf,
  type BookingDto,
  type RefundStatus,
  type BookingRules,
  type Cell,
  type CourtDto,
  type DayAvailability,
  type Localized,
  type PriceBandDto,
  type PromotionDto,
  type PromotionType,
  type SlotSelection,
  type Ymd,
} from '@pnpb/shared'
import type { Booking, BookingItem, Court, Payment, Prisma, Promotion, Refund, Ticket } from '../generated/prisma/client.ts'
import { prisma } from '../db.ts'
import { ApiError } from './errors.ts'

// ------------------------------------------------------------------ rules (Setting "booking.rules")

export const RULES_KEY = 'booking.rules'

export async function getRules(): Promise<BookingRules> {
  const row = await prisma.setting.findUnique({ where: { key: RULES_KEY } })
  return { ...DEFAULT_BOOKING_RULES, ...((row?.value as Partial<BookingRules> | null) ?? {}) }
}

export async function saveRules(rules: BookingRules, updatedBy: string) {
  const value = rules as unknown as Prisma.InputJsonValue
  await prisma.setting.upsert({ where: { key: RULES_KEY }, create: { key: RULES_KEY, value, updatedBy }, update: { value, updatedBy } })
}

// ------------------------------------------------------------------ DTO helpers

const ymdOfDbDate = (d: Date): Ymd => d.toISOString().slice(0, 10)

export const courtDto = (c: Court): CourtDto => ({ id: c.id, name: c.name as Localized, sortOrder: c.sortOrder, active: c.active })

export const promotionDto = (p: Promotion): PromotionDto => ({
  id: p.id,
  name: p.name as Localized,
  description: (p.description as Localized | null) ?? null,
  startDate: ymdOfDbDate(p.startDate),
  endDate: ymdOfDbDate(p.endDate),
  weekdays: p.weekdays,
  startMinute: p.startMinute,
  endMinute: p.endMinute,
  courtIds: p.courtIds,
  type: p.type as PromotionType,
  value: p.value,
  active: p.active,
})

export async function loadPricing(): Promise<{ bands: PriceBandDto[]; promotions: PromotionDto[] }> {
  const [bands, promos] = await Promise.all([
    prisma.priceBand.findMany({ orderBy: [{ sortOrder: 'asc' }, { startMinute: 'asc' }] }),
    prisma.promotion.findMany({ where: { active: true }, orderBy: { id: 'asc' } }),
  ])
  return { bands, promotions: promos.map(promotionDto) }
}

export const activeCourts = async () =>
  (await prisma.court.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] })).map(courtDto)

// ------------------------------------------------------------------ opening hours

/** Opening hours for one Bangkok date: date override first, then the weekly template. */
export async function hoursFor(date: Ymd): Promise<{ open: number; close: number } | null> {
  const o = await prisma.dateOverride.findUnique({ where: { date: new Date(`${date}T00:00:00Z`) } })
  if (o) return o.closed || o.openMinute == null || o.closeMinute == null ? null : { open: o.openMinute, close: o.closeMinute }
  const w = await prisma.weeklyHours.findUnique({ where: { weekday: weekdayOf(date) } })
  return w?.openMinute == null || w.closeMinute == null ? null : { open: w.openMinute, close: w.closeMinute }
}

// ------------------------------------------------------------------ holds

/** Release unpaid holds whose time is up. Called before reading availability and by the worker. */
/**
 * Release holds that ran out. Holds with an open PromptPay QR are left to the worker
 * (payments.ts expireHoldsWithPayments), which cancels the QR at Stripe first.
 */
export async function expireHolds(now = new Date()) {
  const due = await prisma.booking.findMany({
    where: { status: 'held', holdExpiresAt: { lte: now }, payments: { none: { status: 'pending' } } },
    select: { id: true },
  })
  if (!due.length) return 0
  const ids = due.map((b) => b.id)
  await prisma.$transaction([
    prisma.booking.updateMany({ where: { id: { in: ids }, status: 'held' }, data: { status: 'expired' } }),
    prisma.bookingItem.updateMany({ where: { bookingId: { in: ids } }, data: { active: false } }),
  ])
  return ids.length
}

/** Bookable date window for customers: today … today + daysAhead. */
export async function bookingWindow(now = new Date()) {
  const rules = await getRules()
  const today = bkkToday(now)
  return { rules, today, lastDate: addDays(today, rules.daysAhead) }
}

const staffBookingSelect = {
  id: true, code: true, status: true, source: true, guestName: true, guestPhone: true, note: true, createdById: true, createdAt: true,
  paidAt: true, paymentMethod: true, totalAmount: true, amountDue: true, receiptNo: true,
  user: { select: { name: true, phone: true, shortId: true } },
} as const
type ItemWithBooking = BookingItem & { booking: Prisma.BookingGetPayload<{ select: typeof staffBookingSelect }> }

/**
 * Grid for one date. `forStaff` also returns who booked each slot and allows any date.
 */
export async function dayAvailability(date: Ymd, opts: { now?: Date; forStaff?: boolean; exceptBookingId?: string } = {}) {
  const now = opts.now ?? new Date()
  await expireHolds(now)
  const [{ today, lastDate }, courts, hours, pricing] = await Promise.all([bookingWindow(now), activeCourts(), hoursFor(date), loadPricing()])
  const bookable = date >= today && date <= lastDate
  const base: DayAvailability = { date, open: !!hours, openMinute: hours?.open ?? null, closeMinute: hours?.close ?? null, bookable, courts, slots: [] }
  const bookings: { courtId: number; minute: number; item: ItemWithBooking }[] = []
  if (!hours) return { ...base, bookings }

  const dayStart = toInstant(date, hours.open)
  const dayEnd = toInstant(date, hours.close)
  const [blocks, items] = await Promise.all([
    prisma.courtBlock.findMany({ where: { startsAt: { lt: dayEnd }, endsAt: { gt: dayStart } } }),
    prisma.bookingItem.findMany({
      where: { active: true, startsAt: { lt: dayEnd }, endsAt: { gt: dayStart }, ...(opts.exceptBookingId ? { bookingId: { not: opts.exceptBookingId } } : {}) },
      include: { booking: { select: staffBookingSelect } },
    }),
  ])
  const own = opts.exceptBookingId
    ? await prisma.bookingItem.findMany({ where: { bookingId: opts.exceptBookingId, active: true, startsAt: { lt: dayEnd }, endsAt: { gt: dayStart } } })
    : []
  const weekday = weekdayOf(date)
  for (let m = hours.open; m + SLOT_MINUTES <= hours.close; m += SLOT_MINUTES) {
    const start = toInstant(date, m)
    const end = toInstant(date, m + SLOT_MINUTES)
    const cells: Cell[] = courts.map((court) => {
      const p = priceHour({ date, weekday, minute: m, courtId: court.id }, pricing.bands, pricing.promotions)
      const cell: Cell = { courtId: court.id, state: 'free', price: p?.price ?? null, basePrice: p?.basePrice ?? null, promotionId: p?.promotionId ?? null }
      const item = items.find((i) => i.courtId === court.id && i.startsAt < end && i.endsAt > start)
      if (item) {
        cell.state = 'booked'
        if (opts.forStaff) bookings.push({ courtId: court.id, minute: m, item })
      } else if (blocks.some((b) => (b.courtId == null || b.courtId === court.id) && b.startsAt < end && b.endsAt > start)) cell.state = 'blocked'
      else if (start <= now) cell.state = 'past'
      else if (!p) cell.state = 'noprice'
      if (own.some((i) => i.courtId === court.id && i.startsAt < end && i.endsAt > start)) cell.mine = true
      return cell
    })
    base.slots.push({ minute: m, cells })
  }
  return { ...base, bookings }
}

// ------------------------------------------------------------------ create hold

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const newCode = () => 'BK-' + Array.from({ length: 5 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')

/** Postgres exclusion violation on BookingItem_no_overlap (two bookings on the same court & time). */
export function isOverlapError(err: unknown): boolean {
  const seen = new Set<unknown>()
  const walk = (e: unknown): boolean => {
    if (!e || typeof e !== 'object' || seen.has(e)) return false
    seen.add(e)
    const o = e as Record<string, unknown>
    if (o.code === '23P01' || o.originalCode === '23P01') return true
    if (typeof o.message === 'string' && o.message.includes('BookingItem_no_overlap')) return true
    return walk(o.cause) || walk(o.meta)
  }
  return walk(err)
}

export type PricedHour = SlotSelection & { price: number; basePrice: number; promotionId: number | null }

/** Merge neighbouring hours on the same court into one item. Hours `isOld` says are still held elsewhere stay inactive. */
export function mergeHours(hours: PricedHour[], isOld: (courtId: number, start: Date) => boolean = () => false) {
  const priced = [...hours].sort((a, b) => a.courtId - b.courtId || a.date.localeCompare(b.date) || a.minute - b.minute)
  const items: Prisma.BookingItemCreateWithoutBookingInput[] = []
  let run: PricedHour[] = []
  const flush = () => {
    if (!run.length) return
    const f = run[0]!, l = run[run.length - 1]!
    items.push({
      court: { connect: { id: f.courtId } },
      startsAt: toInstant(f.date, f.minute),
      endsAt: toInstant(l.date, l.minute + SLOT_MINUTES),
      price: run.reduce((n, h) => n + h.price, 0),
      basePrice: run.reduce((n, h) => n + h.basePrice, 0),
      breakdown: run.map((h) => ({ minute: h.minute, price: h.price, basePrice: h.basePrice, promotionId: h.promotionId })),
      active: !isOld(f.courtId, toInstant(f.date, f.minute)),
    })
    run = []
  }
  for (const h of priced) {
    const prev = run[run.length - 1]
    const sameKind = prev && isOld(prev.courtId, toInstant(prev.date, prev.minute)) === isOld(h.courtId, toInstant(h.date, h.minute))
    if (prev && !(sameKind && prev.courtId === h.courtId && prev.date === h.date && prev.minute + SLOT_MINUTES === h.minute)) flush()
    run.push(h)
  }
  flush()
  return items
}

/**
 * Turn a selection of hours into one held booking (unpaid, expires after rules.holdMinutes).
 * Any earlier unpaid hold of the same customer is released first (one hold per customer).
 */
export async function createHold(userId: string, selection: SlotSelection[], opts: { now?: Date; replacesId?: string } = {}) {
  const now = opts.now ?? new Date()
  const { rules, today, lastDate } = await bookingWindow(now)
  // Changing a booking: its own hours count as free, and its value is credited.
  const old = opts.replacesId ? await prisma.booking.findUnique({ where: { id: opts.replacesId }, include: { items: { where: { active: true } } } }) : null
  if (opts.replacesId) {
    if (!old || old.userId !== userId) throw new ApiError(404, 'NOT_FOUND')
    const why = changeBlocked(old, old.items, rules, now)
    if (why) throw new ApiError(409, 'CHANGE_NOT_ALLOWED', undefined, { reason: why })
  }
  const isOld = (courtId: number, start: Date) => !!old?.items.some((i) => i.courtId === courtId && i.startsAt <= start && i.endsAt > start)
  const unique = [...new Map(selection.map((s) => [`${s.courtId}|${s.date}|${s.minute}`, s])).values()]
  if (!unique.length) throw new ApiError(400, 'VALIDATION')
  if (rules.maxHoursPerBooking > 0 && unique.length * (SLOT_MINUTES / 60) > rules.maxHoursPerBooking) throw new ApiError(400, 'TOO_MANY_HOURS')

  // Check every hour against the live grid of its date.
  const priced: PricedHour[] = []
  for (const date of [...new Set(unique.map((s) => s.date))].sort()) {
    if (!isYmd(date) || date < today || date > lastDate) throw new ApiError(400, 'DATE_NOT_BOOKABLE')
    const day = await dayAvailability(date, { now, exceptBookingId: old?.id })
    for (const s of unique.filter((x) => x.date === date)) {
      const cell = day.slots.find((r) => r.minute === s.minute)?.cells.find((c) => c.courtId === s.courtId)
      if (!cell) throw new ApiError(409, 'SLOT_UNAVAILABLE', undefined, s)
      if (cell.state === 'booked') throw new ApiError(409, 'SLOT_TAKEN', undefined, s)
      if (cell.state !== 'free' || cell.price == null) throw new ApiError(409, 'SLOT_UNAVAILABLE', undefined, s)
      priced.push({ ...s, price: cell.price, basePrice: cell.basePrice!, promotionId: cell.promotionId })
    }
  }

  if (old) {
    const oldHours = old.items.reduce((n, i) => n + (i.endsAt.getTime() - i.startsAt.getTime()) / (SLOT_MINUTES * 60_000), 0)
    if (priced.length === oldHours && priced.every((h) => isOld(h.courtId, toInstant(h.date, h.minute)))) throw new ApiError(400, 'NO_CHANGE')
  }

  // Hours the old booking still holds stay inactive until the change is confirmed.
  const items = mergeHours(priced, isOld)
  const total = items.reduce((n, i) => n + (i.price as number), 0)
  const credit = old ? old.totalAmount : 0
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const stale = await tx.booking.findMany({ where: { userId, status: 'held' }, select: { id: true } })
        if (stale.length) {
          const ids = stale.map((b) => b.id)
          await tx.booking.updateMany({ where: { id: { in: ids } }, data: { status: 'cancelled', cancelledAt: now, cancelReason: 'replaced' } })
          await tx.bookingItem.updateMany({ where: { bookingId: { in: ids } }, data: { active: false } })
        }
        return tx.booking.create({
          data: {
            code: newCode(),
            userId,
            source: 'online',
            status: 'held',
            holdExpiresAt: new Date(now.getTime() + rules.holdMinutes * 60_000),
            totalAmount: total,
            creditAmount: credit,
            amountDue: Math.max(0, total - credit),
            replacesId: old?.id ?? null,
            changeCount: old ? old.changeCount + 1 : 0,
            items: { create: items },
          },
        })
      })
    } catch (err) {
      if (isOverlapError(err)) throw new ApiError(409, 'SLOT_TAKEN')
      const code = (err as { code?: string }).code
      if (code === 'P2002' && attempt < 3) continue // booking code collision: try another
      throw err
    }
  }
}

// ------------------------------------------------------------------ change / ticket rules

const firstStart = (items: Pick<BookingItem, 'startsAt'>[]) => (items.length ? new Date(Math.min(...items.map((i) => i.startsAt.getTime()))) : null)

/** Why this booking cannot be changed now (null = it can). */
/** Booked by staff, to be paid at the counter, not paid yet: no change, no ticket (its value was never paid). */
export const isUnpaid = (b: Pick<Booking, 'paidAt' | 'amountDue' | 'status'>) => b.status === 'confirmed' && !b.paidAt && b.amountDue > 0

export function changeBlocked(b: Pick<Booking, 'status' | 'changeCount' | 'paidAt' | 'amountDue'>, items: Pick<BookingItem, 'startsAt'>[], rules: BookingRules, now = new Date()) {
  const start = firstStart(items)
  if (b.status !== 'confirmed' || !start) return 'status'
  if (isUnpaid(b)) return 'unpaid'
  if (b.changeCount >= rules.maxChanges) return 'limit'
  if (start.getTime() - rules.changeHoursBefore * 3_600_000 <= now.getTime()) return 'late'
  return null
}

/** Why this booking cannot become a ticket now (null = it can). */
export function ticketBlocked(b: Pick<Booking, 'status' | 'paidAt' | 'amountDue'>, items: Pick<BookingItem, 'startsAt'>[], rules: BookingRules, now = new Date()) {
  const start = firstStart(items)
  if (!rules.ticketsEnabled) return 'off'
  if (b.status !== 'confirmed' || !start) return 'status'
  if (isUnpaid(b)) return 'unpaid'
  if (start.getTime() - rules.ticketHoursBefore * 3_600_000 <= now.getTime()) return 'late'
  return null
}

/** Court-hours in a booking (2 courts × 1 hour = 2). */
export const bookingHours = (items: Pick<BookingItem, 'startsAt' | 'endsAt'>[]) =>
  items.reduce((n, i) => n + Math.round((i.endsAt.getTime() - i.startsAt.getTime()) / (SLOT_MINUTES * 60_000)), 0)

/** Price of each hour in a booking (from the per-hour breakdown). */
export const hourPrices = (items: Pick<BookingItem, 'breakdown' | 'price'>[]) =>
  items.flatMap((i) => (Array.isArray(i.breakdown) ? (i.breakdown as { price: number }[]).map((h) => h.price) : [i.price]))

// ------------------------------------------------------------------ serialisation

type BookingFull = Booking & {
  items: (BookingItem & { court: Court })[]
  payments: Payment[]
  replaces: Pick<Booking, 'id' | 'code'> | null
  replacedBy: Pick<Booking, 'id' | 'code' | 'status'>[]
  ticket: Pick<Ticket, 'id' | 'code'> | null
  createdTicket: Pick<Ticket, 'id' | 'code'> | null
  refunds: Refund[]
}

export async function bookingDto(b: BookingFull, rules?: BookingRules): Promise<BookingDto> {
  const r = rules ?? (await getRules())
  const items = [...b.items].sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime() || x.courtId - y.courtId)
  const first = items[0]?.startsAt ?? b.createdAt
  const now = new Date()
  // Items of a held change that overlap the old booking are inactive until it is confirmed.
  const live = b.status === 'held' || b.status === 'confirmed' ? items : []
  const changed = b.replacedBy.find((x) => x.status === 'confirmed')
  return {
    id: b.id,
    code: b.code,
    status: b.status as BookingDto['status'],
    source: b.source,
    totalAmount: b.totalAmount,
    baseAmount: items.reduce((n, i) => n + i.basePrice, 0),
    holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
    paidAt: b.paidAt?.toISOString() ?? null,
    paymentMethod: b.paymentMethod,
    createdAt: b.createdAt.toISOString(),
    cancelReason: b.cancelReason,
    cancelNote: b.cancelNote,
    refunds: b.refunds.map((r) => ({ amount: r.amount, method: r.method, status: r.status as RefundStatus, createdAt: r.createdAt.toISOString() })),
    startsAt: first.toISOString(),
    canChangeUntil: new Date(first.getTime() - r.changeHoursBefore * 3_600_000).toISOString(),
    canTicketUntil: new Date(first.getTime() - r.ticketHoursBefore * 3_600_000).toISOString(),
    changeCount: b.changeCount,
    changesLeft: Math.max(0, r.maxChanges - b.changeCount),
    canChange: !changeBlocked(b, live, r, now),
    canTicket: !ticketBlocked(b, live, r, now),
    amountDue: b.amountDue,
    creditAmount: b.creditAmount,
    replaces: b.replaces ? { id: b.replaces.id, code: b.replaces.code } : null,
    replacedBy: changed ? { id: changed.id, code: changed.code } : null,
    usedTicket: b.ticket ? { id: b.ticket.id, code: b.ticket.code, hours: b.ticketHours } : null,
    ticket: b.createdTicket ? { id: b.createdTicket.id, code: b.createdTicket.code } : null,
    receiptNo: b.receiptNo == null ? null : formatReceiptNo(b.receiptNo),
    payment: (() => {
      const p = b.status === 'held' ? b.payments.find((x) => x.status === 'pending' && x.qrData) : undefined
      return p ? { qrData: p.qrData!, amount: p.amount, provider: p.provider, testMode: p.testMode } : null
    })(),
    items: items.map((i) => {
      const s = fromInstant(i.startsAt)
      return {
        id: i.id,
        courtId: i.courtId,
        courtName: i.court.name as Localized,
        date: s.ymd,
        startMinute: s.minute,
        endMinute: s.minute + Math.round((i.endsAt.getTime() - i.startsAt.getTime()) / 60_000),
        price: i.price,
        basePrice: i.basePrice,
      }
    }),
  }
}

export const bookingInclude = {
  items: { include: { court: true } },
  payments: { where: { status: 'pending' } },
  replaces: { select: { id: true, code: true } },
  replacedBy: { select: { id: true, code: true, status: true } },
  ticket: { select: { id: true, code: true } },
  createdTicket: { select: { id: true, code: true } },
  refunds: { orderBy: { createdAt: 'desc' } },
} as const
