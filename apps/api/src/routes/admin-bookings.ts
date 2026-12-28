import { Hono } from 'hono'
import { z } from 'zod'
import {
  ADMIN_BOOKING_VIEWS,
  REFUND_METHODS,
  addDays,
  formatShortId,
  isPlaceholderEmail,
  isYmd,
  parseShortId,
  toInstant,
  type AdminBookingDetail,
  type AdminBookingRow,
  type AdminBookingView,
  type BookingStatus,
  type RefundStatus,
} from '@pnpb/shared'
import { Prisma } from '../generated/prisma/client.ts'
import { prisma } from '../db.ts'
import { audit } from '../lib/audit.ts'
import { bookingDto, bookingInclude, expireHolds } from '../lib/booking.ts'
import { ApiError, readBody } from '../lib/errors.ts'
import { cancelByStaff, chainOf, moneyOf, notifyRefund, refundBooking, staffMayCancel, ticketBack } from '../lib/refunds.ts'
import { requestInfo } from '../lib/request-info.ts'
import { staffMayTicket, ticketByStaff } from '../lib/tickets.ts'
import { currentUser, requirePermission, requireUser, type AppEnv } from '../middleware.ts'

const PAGE = 50
const rowInclude = {
  ...bookingInclude,
  user: { select: { id: true, name: true, phone: true, shortId: true, email: true } },
} as const
type RowBooking = Prisma.BookingGetPayload<{ include: typeof rowInclude }>

async function toRow(b: RowBooking): Promise<AdminBookingRow> {
  const dto = await bookingDto(b)
  return {
    id: b.id,
    code: b.code,
    status: b.status as BookingStatus,
    source: b.source,
    customer: b.user
      ? { id: b.user.id, name: b.user.name, phone: b.user.phone, shortId: formatShortId(b.user.shortId) }
      : { id: null, name: b.guestName, phone: b.guestPhone, shortId: null },
    startsAt: dto.items.length ? dto.startsAt : null,
    items: dto.items,
    totalAmount: b.totalAmount,
    amountDue: b.amountDue,
    paidAt: dto.paidAt,
    paymentMethod: b.paymentMethod,
    receiptNo: dto.receiptNo,
    cancelReason: b.cancelReason,
    refunded: b.refunds.filter((r) => r.status !== 'failed').reduce((n, r) => n + r.amount, 0),
  }
}

/**
 * Booking ids for the list, in the order shown. Plain SQL because the order is by the first
 * hour of play (a booking can have several courts and days).
 */
async function findIds(o: { view: AdminBookingView; q: string; date: string | null; userId: string | null; page: number }) {
  const now = new Date()
  const where: Prisma.Sql[] = [Prisma.sql`NOT (b.status = 'cancelled' AND b."cancelReason" = 'replaced')`]
  if (o.view === 'upcoming') where.push(Prisma.sql`b.status IN ('held', 'confirmed')`)
  if (o.view === 'past') where.push(Prisma.sql`b.status IN ('confirmed', 'completed', 'no_show')`)
  if (o.view === 'cancelled') where.push(Prisma.sql`b.status = 'cancelled'`)
  if (o.userId) where.push(Prisma.sql`b."userId" = ${o.userId}`)
  if (o.date) {
    where.push(Prisma.sql`EXISTS (SELECT 1 FROM "BookingItem" d WHERE d."bookingId" = b.id AND d."startsAt" < ${toInstant(addDays(o.date, 1), 0)} AND d."endsAt" > ${toInstant(o.date, 0)})`)
  }
  if (o.q) {
    const like = `%${o.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
    const digits = o.q.replace(/[\s-]/g, '')
    const shortId = parseShortId(o.q)
    const receipt = /^r-?0*(\d{1,9})$/i.exec(o.q)
    const or: Prisma.Sql[] = [
      Prisma.sql`b.code ILIKE ${like}`,
      Prisma.sql`b."guestName" ILIKE ${like}`,
      Prisma.sql`u.name ILIKE ${like}`,
      Prisma.sql`u.email ILIKE ${like}`,
    ]
    if (digits.length >= 3 && /^\+?\d+$/.test(digits)) or.push(Prisma.sql`replace(replace(coalesce(u.phone, b."guestPhone", ''), ' ', ''), '-', '') LIKE ${`%${digits}%`}`)
    if (shortId != null) or.push(Prisma.sql`u."shortId" = ${shortId}`)
    if (receipt) or.push(Prisma.sql`b."receiptNo" = ${Number(receipt[1])}`)
    where.push(Prisma.sql`(${Prisma.join(or, ' OR ')})`)
  }
  const having =
    o.view === 'upcoming' ? Prisma.sql`HAVING max(i."endsAt") > ${now}` : o.view === 'past' ? Prisma.sql`HAVING max(i."endsAt") <= ${now}` : Prisma.empty
  const order =
    o.view === 'upcoming'
      ? Prisma.sql`ORDER BY min(i."startsAt") ASC, b.id`
      : o.view === 'cancelled'
        ? Prisma.sql`ORDER BY b."cancelledAt" DESC NULLS LAST, b.id`
        : o.view === 'past' || o.date
          ? Prisma.sql`ORDER BY min(i."startsAt") DESC, b.id`
          : Prisma.sql`ORDER BY b."createdAt" DESC, b.id`
  const base = Prisma.sql`
    FROM "Booking" b
    LEFT JOIN "User" u ON u.id = b."userId"
    LEFT JOIN "BookingItem" i ON i."bookingId" = b.id
    WHERE ${Prisma.join(where, ' AND ')}
    GROUP BY b.id ${having}`
  const [rows, count] = await Promise.all([
    prisma.$queryRaw<{ id: string }[]>`SELECT b.id ${base} ${order} LIMIT ${PAGE} OFFSET ${(o.page - 1) * PAGE}`,
    prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM (SELECT b.id ${base}) x`,
  ])
  return { ids: rows.map((r) => r.id), total: Number(count[0]?.n ?? 0) }
}

async function loadRow(id: string) {
  const b = await prisma.booking.findUnique({ where: { id }, include: rowInclude })
  if (!b) throw new ApiError(404, 'NOT_FOUND')
  return b
}

async function detail(id: string): Promise<AdminBookingDetail> {
  const b = await loadRow(id)
  const chain = await chainOf(b.id)
  const m = await moneyOf(chain.map((x) => x.id))
  const people = await prisma.user.findMany({
    where: { id: { in: [b.cancelledById, b.createdById, ...m.refunds.map((r) => r.createdById)].filter((x): x is string => !!x) } },
    select: { id: true, name: true },
  })
  const nameOf = (uid: string | null) => people.find((p) => p.id === uid)?.name ?? null
  const codeOf = (bid: string) => chain.find((x) => x.id === bid)?.code ?? ''
  const back = await ticketBack(b)
  const refundableStatus = ['confirmed', 'cancelled', 'completed', 'no_show'].includes(b.status)
  return {
    row: await toRow(b),
    booking: await bookingDto(b),
    customerEmail: b.user && !isPlaceholderEmail(b.user.email) ? b.user.email : null,
    note: b.note,
    cancelNote: b.cancelNote,
    cancelledAt: b.cancelledAt?.toISOString() ?? null,
    cancelledBy: nameOf(b.cancelledById),
    createdBy: nameOf(b.createdById),
    payments: m.payments.map((p) => ({
      id: p.id,
      provider: p.provider,
      method: p.method,
      amount: p.amount,
      status: p.status,
      testMode: p.testMode,
      paidAt: p.paidAt?.toISOString() ?? null,
      createdAt: p.createdAt.toISOString(),
      bookingCode: codeOf(p.bookingId),
    })),
    refunds: m.refunds.map((r) => ({
      id: r.id,
      amount: r.amount,
      method: r.method,
      provider: r.provider,
      status: r.status as RefundStatus,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
      doneAt: r.doneAt?.toISOString() ?? null,
      by: nameOf(r.createdById),
    })),
    refundable: refundableStatus ? m.refundable : 0,
    refundableOnline: refundableStatus ? m.refundableOnline : 0,
    onlineNeedsEmail: !!b.user && isPlaceholderEmail(b.user.email),
    canCancel: staffMayCancel(b),
    canTicket: staffMayTicket(b),
    canRefund: refundableStatus && m.refundable > 0,
    ticketHoursBack: back?.hours ?? 0,
  }
}

const refundBody = z.object({
  method: z.enum(REFUND_METHODS),
  amount: z.number().int().positive().max(1_000_000),
  note: z.string().trim().max(300).nullable().optional(),
})

/** Office / admin: every booking, cancel and refund (SPEC §5, §12 Admin → Bookings). */
export const adminBookingRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .use(requirePermission('booking.manage'))

  .get('/bookings', async (c) => {
    await expireHolds()
    const view = (ADMIN_BOOKING_VIEWS as readonly string[]).includes(c.req.query('view') ?? '') ? (c.req.query('view') as AdminBookingView) : 'upcoming'
    const date = c.req.query('date') ?? null
    if (date && !isYmd(date)) throw new ApiError(400, 'VALIDATION')
    const page = Math.max(1, Math.min(1000, Number(c.req.query('page')) || 1))
    const { ids, total } = await findIds({ view, q: (c.req.query('q') ?? '').trim().slice(0, 100), date, userId: c.req.query('userId') || null, page })
    const rows = await prisma.booking.findMany({ where: { id: { in: ids } }, include: rowInclude })
    const byId = new Map(rows.map((b) => [b.id, b]))
    return c.json({ total, page, pageSize: PAGE, rows: await Promise.all(ids.map((id) => toRow(byId.get(id)!))) })
  })

  .get('/bookings/:id', async (c) => c.json(await detail(c.req.param('id'))))

  .post('/bookings/:id/cancel', async (c) => {
    const actor = currentUser(c)
    const body = await readBody(c, z.object({ note: z.string().trim().min(1).max(500), refund: refundBody.nullable().optional() }))
    const r = await cancelByStaff(c.req.param('id'), actor, { note: body.note, refund: body.refund })
    await audit({
      actorId: actor.id,
      action: 'booking.cancel',
      entity: 'Booking',
      entityId: r.booking.id,
      before: { status: r.booking.status },
      after: {
        code: r.booking.code,
        note: body.note,
        refunds: r.refunds.map((x) => ({ amount: x.amount, method: x.method, status: x.status })),
        ...(r.ticketBack ? { ticketBack: r.ticketBack } : {}),
      },
      ip: requestInfo(c.req.raw.headers).ip,
    })
    const out = await detail(r.booking.id)
    // Cancelled either way; say so when the money did not go.
    if (r.refundError) {
      const code = r.refundError instanceof ApiError ? r.refundError.code : 'REFUND_FAILED'
      return c.json({ ...out, refundError: code })
    }
    return c.json(out)
  })

  /** The club cannot give the courts (e.g. maintenance): the booking becomes a ticket. */
  .post('/bookings/:id/ticket', async (c) => {
    const actor = currentUser(c)
    const { note } = await readBody(c, z.object({ note: z.string().trim().min(1).max(500) }))
    const ticket = await ticketByStaff(c.req.param('id'), actor, note)
    await audit({
      actorId: actor.id,
      action: 'booking.ticket_by_staff',
      entity: 'Booking',
      entityId: c.req.param('id'),
      before: { status: 'confirmed' },
      after: { note, ticket: ticket.code, hours: ticket.hours, value: ticket.value },
      ip: requestInfo(c.req.raw.headers).ip,
    })
    return c.json(await detail(c.req.param('id')))
  })

  .post('/bookings/:id/refund', async (c) => {
    const actor = currentUser(c)
    const body = await readBody(c, refundBody)
    const b = await loadRow(c.req.param('id'))
    const refunds = await refundBooking(b.id, actor, body)
    await audit({
      actorId: actor.id,
      action: 'booking.refund',
      entity: 'Booking',
      entityId: b.id,
      after: { code: b.code, note: body.note ?? null, refunds: refunds.map((x) => ({ amount: x.amount, method: x.method, status: x.status })) },
      ip: requestInfo(c.req.raw.headers).ip,
    })
    await notifyRefund(b.id, refunds)
    return c.json(await detail(b.id))
  })

