import { Hono } from 'hono'
import { z } from 'zod'
import {
  PROMOTION_TYPES,
  WALKIN_METHODS,
  addDays,
  weekdayOf,
  STAFF_BOOKING_PAYMENTS,
  bkkToday,
  can,
  fromInstant,
  isYmd,
  toInstant,
  type BookingRules,
  type PriceBandDto,
  type Role,
} from '@pnpb/shared'
import { Prisma, type CourtBlock } from '../generated/prisma/client.ts'
import { prisma } from '../db.ts'
import { audit } from '../lib/audit.ts'
import { courtDto, getRules, promotionDto, saveRules } from '../lib/booking.ts'
import { createStaffBooking, createWalkin, setAttendance, staffDay, staffWeek, takePayment, voidWalkin } from '../lib/staff.ts'
import { ApiError, readBody } from '../lib/errors.ts'
import { requestInfo } from '../lib/request-info.ts'
import { currentUser, requirePermission, type AppEnv } from '../middleware.ts'

const localized = z.object({ th: z.string().trim().min(1).max(100), en: z.string().trim().max(100).optional(), zh: z.string().trim().max(100).optional() })
const longLocalized = z.object({ th: z.string().trim().max(500), en: z.string().trim().max(500).optional(), zh: z.string().trim().max(500).optional() })
const minute = z.number().int().min(0).max(1440)
const weekdays = z.array(z.number().int().min(0).max(6)).max(7).transform((a) => [...new Set(a)].sort())
const ymd = z.string().refine(isYmd)
const dbDate = (d: string) => new Date(`${d}T00:00:00Z`)

const blockDto = (b: CourtBlock) => {
  const s = fromInstant(b.startsAt), e = fromInstant(b.endsAt)
  return { id: b.id, courtId: b.courtId, date: s.ymd, startMinute: s.minute, endMinute: e.ymd === s.ymd ? e.minute : 1440, reason: b.reason, startsAt: b.startsAt.toISOString(), endsAt: b.endsAt.toISOString() }
}

function bandsOverlap(bands: PriceBandDto[]) {
  for (let i = 0; i < bands.length; i++)
    for (let j = i + 1; j < bands.length; j++) {
      const a = bands[i]!, b = bands[j]!
      if (!!a.weekdays.length !== !!b.weekdays.length) continue // weekday-specific bands override "every day"
      const sameDays = !a.weekdays.length || a.weekdays.some((d) => b.weekdays.includes(d))
      if (sameDays && a.startMinute < b.endMinute && b.startMinute < a.endMinute) return true
    }
  return false
}

const ip = (c: { req: { raw: Request } }) => requestInfo(c.req.raw.headers).ip

/** Courts, opening hours, closures, blocks, booking rules, prices and promotions (mounted at /api/admin). */
export const scheduleRoutes = new Hono<AppEnv>()
  // ---------------------------------------------------------------- read
  .get('/schedule', requirePermission('schedule.view'), async (c) => {
    const today = bkkToday()
    const [courts, weekly, overrides, blocks, rules] = await Promise.all([
      prisma.court.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }),
      prisma.weeklyHours.findMany({ orderBy: { weekday: 'asc' } }),
      prisma.dateOverride.findMany({ where: { date: { gte: dbDate(today) } }, orderBy: { date: 'asc' } }),
      prisma.courtBlock.findMany({ where: { endsAt: { gt: new Date() } }, orderBy: { startsAt: 'asc' } }),
      getRules(),
    ])
    const weeklyFull = Array.from({ length: 7 }, (_, d) => weekly.find((w) => w.weekday === d) ?? { weekday: d, openMinute: null, closeMinute: null })
    return c.json({
      today,
      courts: courts.map(courtDto),
      weekly: weeklyFull,
      overrides: overrides.map((o) => ({ date: o.date.toISOString().slice(0, 10), closed: o.closed, openMinute: o.openMinute, closeMinute: o.closeMinute, note: o.note })),
      blocks: blocks.map(blockDto),
      rules,
    })
  })

  /** Staff day view: the grid plus who booked what. */
  .get('/schedule/day', requirePermission('schedule.view'), async (c) => {
    const date = c.req.query('date') ?? bkkToday()
    if (!isYmd(date)) throw new ApiError(400, 'VALIDATION')
    return c.json(await staffDay(date, currentUser(c)))
  })

  /** Staff week view: seven days from `from` (default: this week's Monday), how full each hour is. */
  .get('/schedule/week', requirePermission('schedule.view'), async (c) => {
    const today = bkkToday()
    const from = c.req.query('from') ?? addDays(today, -((weekdayOf(today) + 6) % 7))
    if (!isYmd(from)) throw new ApiError(400, 'VALIDATION')
    return c.json(await staffWeek(from))
  })

  /** Walk-in: free hours today (also the one already running), paid at the counter. */
  .post('/schedule/walkins', requirePermission('booking.walkin'), async (c) => {
    const actor = currentUser(c)
    const body = await readBody(
      c,
      z.object({
        slots: z.array(z.object({ courtId: z.number().int().positive(), date: ymd, minute })).min(1).max(100),
        method: z.enum(WALKIN_METHODS),
        name: z.string().trim().max(100).optional(),
        phone: z.string().trim().max(30).optional(),
        note: z.string().trim().max(200).optional(),
      }),
    )
    const b = await createWalkin(actor.id, body)
    await audit({ actorId: actor.id, action: 'walkin.create', entity: 'Booking', entityId: b.id, after: { code: b.code, method: body.method, total: b.totalAmount }, ip: ip(c) })
    return c.json({ id: b.id, code: b.code, total: b.totalAmount }, 201)
  })

  /** Office books for a member (phone / LINE): paid now, or at the counter when they come. */
  .post('/schedule/bookings', requirePermission('customer.edit'), async (c) => {
    const actor = currentUser(c)
    const body = await readBody(
      c,
      z.object({
        userId: z.string().min(1).max(40),
        slots: z.array(z.object({ courtId: z.number().int().positive(), date: ymd, minute })).min(1).max(200),
        payment: z.enum(STAFF_BOOKING_PAYMENTS),
        note: z.string().trim().max(200).optional(),
      }),
    )
    const b = await createStaffBooking(actor.id, body)
    await audit({ actorId: actor.id, action: 'booking.staff_create', entity: 'Booking', entityId: b.id, after: { code: b.code, userId: body.userId, payment: body.payment, total: b.totalAmount }, ip: ip(c) })
    return c.json({ id: b.id, code: b.code, total: b.totalAmount }, 201)
  })

  /** A member who was to pay at the counter pays now. */
  .post('/schedule/bookings/:id/payment', requirePermission('booking.walkin'), async (c) => {
    const actor = currentUser(c)
    const { method } = await readBody(c, z.object({ method: z.enum(WALKIN_METHODS) }))
    const b = await takePayment(c.req.param('id'), method)
    await audit({ actorId: actor.id, action: 'booking.take_payment', entity: 'Booking', entityId: b.id, after: { code: b.code, method, amount: b.amountDue }, ip: ip(c) })
    return c.json({ id: b.id, receiptNo: b.receiptNo })
  })

  /** Undo a walk-in recorded by mistake: the courts are free again and the money is no longer counted. */
  .post('/schedule/walkins/:id/void', requirePermission('booking.walkin'), async (c) => {
    const actor = currentUser(c)
    const b = await voidWalkin(c.req.param('id'), actor)
    await audit({ actorId: actor.id, action: 'walkin.void', entity: 'Booking', entityId: b.id, before: { code: b.code, method: b.paymentMethod, total: b.totalAmount }, ip: ip(c) })
    return c.json({ ok: true })
  })

  /** Check-in / did not come, for everything this booking has on that date (null = undo). */
  .put('/schedule/bookings/:id/attendance', requirePermission('booking.checkin'), async (c) => {
    const actor = currentUser(c)
    const { date, attendance } = await readBody(c, z.object({ date: ymd, attendance: z.enum(['here', 'no_show']).nullable() }))
    const r = await setAttendance(c.req.param('id'), date, attendance, actor.id)
    await audit({ actorId: actor.id, action: 'booking.attendance', entity: 'Booking', entityId: r.id, before: { code: r.code, attendance: r.before }, after: { date, attendance }, ip: ip(c) })
    return c.json({ ok: true })
  })

  .get('/pricing', requirePermission('schedule.view'), async (c) => {
    const [bands, promotions] = await Promise.all([
      prisma.priceBand.findMany({ orderBy: [{ sortOrder: 'asc' }, { startMinute: 'asc' }] }),
      prisma.promotion.findMany({ orderBy: [{ endDate: 'desc' }, { id: 'desc' }] }),
    ])
    return c.json({ bands, promotions: promotions.map(promotionDto), today: bkkToday() })
  })

  // ---------------------------------------------------------------- courts
  .post('/schedule/courts', requirePermission('schedule.manage'), async (c) => {
    const actor = currentUser(c)
    const { name } = await readBody(c, z.object({ name: localized }))
    const max = await prisma.court.aggregate({ _max: { sortOrder: true } })
    const court = await prisma.court.create({ data: { name, sortOrder: (max._max.sortOrder ?? 0) + 1 } })
    await audit({ actorId: actor.id, action: 'court.create', entity: 'Court', entityId: String(court.id), after: courtDto(court), ip: ip(c) })
    return c.json(courtDto(court), 201)
  })

  .patch('/schedule/courts/:id', requirePermission('schedule.manage'), async (c) => {
    const actor = currentUser(c)
    const id = Number(c.req.param('id'))
    const body = await readBody(c, z.object({ name: localized.optional(), sortOrder: z.number().int().min(0).max(999).optional(), active: z.boolean().optional() }))
    const before = await prisma.court.findUnique({ where: { id } })
    if (!before) throw new ApiError(404, 'NOT_FOUND')
    const court = await prisma.court.update({ where: { id }, data: body })
    await audit({ actorId: actor.id, action: 'court.update', entity: 'Court', entityId: String(id), before: courtDto(before), after: courtDto(court), ip: ip(c) })
    return c.json(courtDto(court))
  })

  // ---------------------------------------------------------------- hours
  .put('/schedule/weekly', requirePermission('schedule.manage'), async (c) => {
    const actor = currentUser(c)
    const { days } = await readBody(
      c,
      z.object({
        days: z
          .array(z.object({ weekday: z.number().int().min(0).max(6), openMinute: minute.nullable(), closeMinute: minute.nullable() }))
          .length(7)
          .refine((d) => d.every((x) => (x.openMinute == null) === (x.closeMinute == null) && (x.openMinute == null || x.openMinute < x.closeMinute!))),
      }),
    )
    const before = await prisma.weeklyHours.findMany({ orderBy: { weekday: 'asc' } })
    await prisma.$transaction(days.map((d) => prisma.weeklyHours.upsert({ where: { weekday: d.weekday }, create: d, update: d })))
    await audit({ actorId: actor.id, action: 'schedule.weekly', entity: 'WeeklyHours', before, after: days, ip: ip(c) })
    return c.json({ ok: true })
  })

  .put('/schedule/overrides/:date', requirePermission('schedule.manage'), async (c) => {
    const actor = currentUser(c)
    const date = c.req.param('date')
    if (!isYmd(date)) throw new ApiError(400, 'VALIDATION')
    const body = await readBody(
      c,
      z
        .object({ closed: z.boolean(), openMinute: minute.nullable(), closeMinute: minute.nullable(), note: z.string().trim().max(200).nullable() })
        .refine((o) => o.closed || (o.openMinute != null && o.closeMinute != null && o.openMinute < o.closeMinute)),
    )
    const data = body.closed ? { ...body, openMinute: null, closeMinute: null } : body
    await prisma.dateOverride.upsert({ where: { date: dbDate(date) }, create: { date: dbDate(date), ...data }, update: data })
    await audit({ actorId: actor.id, action: 'schedule.override', entity: 'DateOverride', entityId: date, after: data, ip: ip(c) })
    return c.json({ ok: true })
  })

  .delete('/schedule/overrides/:date', requirePermission('schedule.manage'), async (c) => {
    const actor = currentUser(c)
    const date = c.req.param('date')
    if (!isYmd(date)) throw new ApiError(400, 'VALIDATION')
    await prisma.dateOverride.deleteMany({ where: { date: dbDate(date) } })
    await audit({ actorId: actor.id, action: 'schedule.override.remove', entity: 'DateOverride', entityId: date, ip: ip(c) })
    return c.json({ ok: true })
  })

  // ---------------------------------------------------------------- blocks (operators: today only)
  .post('/schedule/blocks', requirePermission('court.block.today'), async (c) => {
    const actor = currentUser(c)
    const body = await readBody(
      c,
      z
        .object({ courtId: z.number().int().positive().nullable(), date: ymd, startMinute: minute, endMinute: minute, reason: z.string().trim().min(1).max(200) })
        .refine((b) => b.startMinute < b.endMinute),
    )
    if (!can(actor.role as Role, 'schedule.manage') && body.date !== bkkToday()) throw new ApiError(403, 'FORBIDDEN')
    const startsAt = toInstant(body.date, body.startMinute)
    const endsAt = toInstant(body.date, body.endMinute)
    const block = await prisma.courtBlock.create({ data: { courtId: body.courtId, startsAt, endsAt, reason: body.reason, createdById: actor.id } })
    // Blocks never cancel bookings automatically: tell staff which ones are affected.
    const affected = await prisma.bookingItem.findMany({
      where: { active: true, startsAt: { lt: endsAt }, endsAt: { gt: startsAt }, ...(body.courtId ? { courtId: body.courtId } : {}) },
      select: { booking: { select: { code: true } } },
    })
    await audit({ actorId: actor.id, action: 'court.block', entity: 'CourtBlock', entityId: block.id, after: blockDto(block), ip: ip(c) })
    return c.json({ block: blockDto(block), affectedBookings: [...new Set(affected.map((a) => a.booking.code))] }, 201)
  })

  .delete('/schedule/blocks/:id', requirePermission('court.block.today'), async (c) => {
    const actor = currentUser(c)
    const block = await prisma.courtBlock.findUnique({ where: { id: c.req.param('id') } })
    if (!block) throw new ApiError(404, 'NOT_FOUND')
    if (!can(actor.role as Role, 'schedule.manage') && fromInstant(block.startsAt).ymd !== bkkToday()) throw new ApiError(403, 'FORBIDDEN')
    await prisma.courtBlock.delete({ where: { id: block.id } })
    await audit({ actorId: actor.id, action: 'court.unblock', entity: 'CourtBlock', entityId: block.id, before: blockDto(block), ip: ip(c) })
    return c.json({ ok: true })
  })

  // ---------------------------------------------------------------- rules
  .put('/schedule/rules', requirePermission('schedule.manage'), async (c) => {
    const actor = currentUser(c)
    const rules: BookingRules = await readBody(
      c,
      z.object({
        daysAhead: z.number().int().min(0).max(365),
        holdMinutes: z.number().int().min(3).max(60),
        maxHoursPerBooking: z.number().int().min(0).max(24 * 7),
        changeHoursBefore: z.number().int().min(0).max(24 * 14),
        maxChanges: z.number().int().min(0).max(10),
        ticketsEnabled: z.boolean(),
        ticketHoursBefore: z.number().int().min(0).max(24 * 14),
        ticketValidDays: z.number().int().min(0).max(3650),
      }),
    )
    const before = await getRules()
    await saveRules(rules, actor.id)
    await audit({ actorId: actor.id, action: 'booking.rules', entity: 'Setting', entityId: 'booking.rules', before, after: rules, ip: ip(c) })
    return c.json(rules)
  })

  // ---------------------------------------------------------------- prices
  .put('/pricing/bands', requirePermission('pricing.manage'), async (c) => {
    const actor = currentUser(c)
    const { bands } = await readBody(
      c,
      z.object({
        bands: z
          .array(z.object({ weekdays, startMinute: minute, endMinute: minute, price: z.number().int().min(0).max(100_000) }).refine((b) => b.startMinute < b.endMinute))
          .max(50),
      }),
    )
    if (bandsOverlap(bands)) throw new ApiError(400, 'VALIDATION', 'Price bands overlap')
    const before = await prisma.priceBand.findMany()
    await prisma.$transaction([prisma.priceBand.deleteMany(), prisma.priceBand.createMany({ data: bands.map((b, i) => ({ ...b, sortOrder: i + 1 })) })])
    await audit({ actorId: actor.id, action: 'pricing.bands', entity: 'PriceBand', before, after: bands, ip: ip(c) })
    return c.json({ ok: true })
  })

  .post('/pricing/promotions', requirePermission('pricing.manage'), async (c) => {
    const actor = currentUser(c)
    const body = await readBody(c, promotionSchema)
    const p = await prisma.promotion.create({ data: promotionData(body) })
    await audit({ actorId: actor.id, action: 'promotion.create', entity: 'Promotion', entityId: String(p.id), after: promotionDto(p), ip: ip(c) })
    return c.json(promotionDto(p), 201)
  })

  .put('/pricing/promotions/:id', requirePermission('pricing.manage'), async (c) => {
    const actor = currentUser(c)
    const id = Number(c.req.param('id'))
    const before = await prisma.promotion.findUnique({ where: { id } })
    if (!before) throw new ApiError(404, 'NOT_FOUND')
    const body = await readBody(c, promotionSchema)
    const p = await prisma.promotion.update({ where: { id }, data: promotionData(body) })
    await audit({ actorId: actor.id, action: 'promotion.update', entity: 'Promotion', entityId: String(id), before: promotionDto(before), after: promotionDto(p), ip: ip(c) })
    return c.json(promotionDto(p))
  })

  .delete('/pricing/promotions/:id', requirePermission('pricing.manage'), async (c) => {
    const actor = currentUser(c)
    const id = Number(c.req.param('id'))
    const before = await prisma.promotion.findUnique({ where: { id } })
    if (!before) throw new ApiError(404, 'NOT_FOUND')
    // Paid bookings keep their own copy of the price, so deleting a promotion changes nothing for them.
    await prisma.promotion.delete({ where: { id } })
    await audit({ actorId: actor.id, action: 'promotion.delete', entity: 'Promotion', entityId: String(id), before: promotionDto(before), ip: ip(c) })
    return c.json({ ok: true })
  })

const promotionSchema = z
  .object({
    name: localized,
    description: longLocalized.nullable(),
    startDate: ymd,
    endDate: ymd,
    weekdays,
    startMinute: minute.nullable(),
    endMinute: minute.nullable(),
    courtIds: z.array(z.number().int().positive()).max(50),
    type: z.enum(PROMOTION_TYPES),
    value: z.number().int().min(0).max(100_000),
    active: z.boolean(),
  })
  .refine((p) => p.startDate <= p.endDate)
  .refine((p) => p.type !== 'percent' || p.value <= 100)
  .refine((p) => p.startMinute == null || p.endMinute == null || p.startMinute < p.endMinute)

function promotionData(p: z.infer<typeof promotionSchema>) {
  return { ...p, description: p.description ?? Prisma.DbNull, startDate: dbDate(p.startDate), endDate: dbDate(p.endDate) }
}
