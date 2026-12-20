import './setup.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { PLACEHOLDER_EMAIL_DOMAIN, addDays, bkkToday, toInstant, type AdminBookingDetail } from '@pnpb/shared'

const { prisma } = await import('../src/db.ts')
const { app } = await import('../src/app.ts')
const { cancelByStaff, refundBooking } = await import('../src/lib/refunds.ts')
const { createWalkin, staffDay } = await import('../src/lib/staff.ts')

const DAY = addDays(bkkToday(), 5)
const at = (h: number, m = 0) => toInstant(DAY, h * 60 + m)
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c
const mk = (id: string, role: string, email = `${id}@example.com`) => prisma.user.create({ data: { id, name: id, email, role, phone: '0812345678' } })

const [office, op, cust, lineOnly] = await Promise.all([
  mk('office', 'office'),
  mk('op', 'operator'),
  mk('cust', 'customer'),
  mk('line1', 'customer', `line1@${PLACEHOLDER_EMAIL_DOMAIN}`),
])
after(() => prisma.$disconnect())

let n = 0
/** A paid booking: one hour per entry, paid through the test payment stand-in. */
async function paid(userId: string, hours: number[], o: { court?: number; amount?: number; replacesId?: string; status?: string; provider?: string } = {}) {
  const amount = o.amount ?? hours.length * 350
  return prisma.booking.create({
    data: {
      code: `BK-R${++n}`,
      userId,
      status: o.status ?? 'confirmed',
      totalAmount: amount,
      amountDue: amount,
      paidAt: at(8),
      paymentMethod: 'test',
      replacesId: o.replacesId,
      items: { create: hours.map((h) => ({ courtId: o.court ?? 1, startsAt: at(h), endsAt: at(h + 1), price: 350, basePrice: 350, breakdown: [] })) },
      payments: { create: { provider: o.provider ?? 'fake', method: 'test', amount, status: 'succeeded', paidAt: at(8), testMode: true } },
    },
  })
}

test('cancel with a refund: courts free, money back, customer told', async () => {
  const b = await paid(cust.id, [10, 11])
  const r = await cancelByStaff(b.id, office, { note: 'Court repair', refund: { method: 'promptpay', amount: 700 } }, at(9))
  assert.equal(r.refundError, null)
  assert.deepEqual(r.refunds.map((x) => [x.amount, x.status]), [[700, 'succeeded']])
  const after = await prisma.booking.findUniqueOrThrow({ where: { id: b.id }, include: { items: true } })
  assert.deepEqual([after.status, after.cancelReason, after.cancelNote], ['cancelled', 'staff', 'Court repair'])
  assert.ok(after.items.every((i) => !i.active))
  assert.equal(await prisma.notification.count({ where: { bookingId: b.id, event: 'booking.cancelled' } }), 1)
  await assert.rejects(cancelByStaff(b.id, office, { note: 'again' }, at(9)), code('INVALID_STATE'))
  await assert.rejects(refundBooking(b.id, office, { method: 'cash', amount: 1 }), code('REFUND_TOO_MUCH'))
})

test('only office / admin; never more than was paid, even when two press at once', async () => {
  const b = await paid(cust.id, [13], { court: 2 })
  await assert.rejects(cancelByStaff(b.id, op, { note: 'x' }), code('FORBIDDEN'))
  await assert.rejects(refundBooking(b.id, op, { method: 'cash', amount: 10 }), code('FORBIDDEN'))
  await assert.rejects(refundBooking(b.id, office, { method: 'cash', amount: 351 }), code('REFUND_TOO_MUCH'))
  await refundBooking(b.id, office, { method: 'cash', amount: 100 })
  const r = await Promise.allSettled([200, 200, 200].map((amount) => refundBooking(b.id, office, { method: 'transfer', amount })))
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1)
  const total = (await prisma.refund.findMany({ where: { bookingId: b.id } })).reduce((s, x) => s + x.amount, 0)
  assert.equal(total, 300)
  assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status, 'confirmed') // a refund alone does not cancel
})

test('a changed booking: money paid on the earlier one can be given back', async () => {
  const first = await paid(cust.id, [15], { court: 3, status: 'changed' })
  const second = await paid(cust.id, [16, 17], { court: 3, amount: 350, replacesId: first.id })
  await assert.rejects(refundBooking(first.id, office, { method: 'cash', amount: 1 }), code('INVALID_STATE'))
  await assert.rejects(refundBooking(second.id, office, { method: 'promptpay', amount: 701 }), code('REFUND_TOO_MUCH'))
  const rows = await refundBooking(second.id, office, { method: 'promptpay', amount: 500 })
  // Newest payment first: 350 from the second booking, 150 from the first.
  assert.deepEqual(rows.map((r) => r.amount), [350, 150])
})

test('Stripe needs an email: a LINE-only customer is paid back by hand', async () => {
  const b = await paid(lineOnly.id, [19])
  await assert.rejects(refundBooking(b.id, office, { method: 'promptpay', amount: 350 }), code('REFUND_NO_EMAIL'))
  await refundBooking(b.id, office, { method: 'transfer', amount: 350 })
})

test('cancel a booking paid with a ticket: the hours go back to the ticket', async () => {
  const source = await paid(cust.id, [7], { court: 2, status: 'ticket' })
  const ticket = await prisma.ticket.create({ data: { code: 'TK-R1', ownerId: cust.id, sourceBookingId: source.id, hours: 2, value: 700, remainingHours: 1, remainingValue: 350, status: 'active' } })
  const used = await prisma.booking.create({
    data: {
      code: 'BK-RT', userId: cust.id, status: 'confirmed', totalAmount: 350, amountDue: 0, creditAmount: 350, ticketId: ticket.id, ticketHours: 1, paidAt: at(8), paymentMethod: 'ticket',
      items: { create: { courtId: 2, startsAt: at(20), endsAt: at(21), price: 350, basePrice: 350, breakdown: [] } },
    },
  })
  const r = await cancelByStaff(used.id, office, { note: 'Rain' }, at(9))
  assert.deepEqual(r.ticketBack, { code: 'TK-R1', hours: 1 })
  const t = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } })
  assert.deepEqual([t.remainingHours, t.remainingValue, t.status], [2, 700, 'active'])
})

test('cash paid back at the counter comes off the day’s cash total', async () => {
  const today = bkkToday()
  const now = new Date()
  // Open round the clock so the running hour can always be sold.
  await prisma.weeklyHours.updateMany({ data: { openMinute: 0, closeMinute: 1440 } })
  await prisma.priceBand.deleteMany()
  await prisma.priceBand.create({ data: { weekdays: [], startMinute: 0, endMinute: 1440, price: 350, sortOrder: 1 } })
  const minute = Math.floor(((now.getTime() + 7 * 3_600_000) % 86_400_000) / 3_600_000) * 60
  const w = await createWalkin(op.id, { slots: [{ courtId: 3, date: today, minute }], method: 'cash' }, now)
  const before = (await staffDay(today, op)).counter.cash
  await refundBooking(w.id, office, { method: 'cash', amount: 50 })
  assert.equal((await staffDay(today, op)).counter.cash, before - 50)
})

test('HTTP: list, search and cancel need office; the log records it', async () => {
  const origin = process.env.PUBLIC_WEB_URL ?? 'http://localhost:5173'
  const login = async (email: string, role: string) => {
    const json = { 'content-type': 'application/json', origin }
    await app.request('/api/auth/sign-up/email', { method: 'POST', headers: json, body: JSON.stringify({ name: role, email, password: 'Password123!' }) })
    await prisma.user.update({ where: { email }, data: { role, emailVerified: true } })
    const r = await app.request('/api/auth/sign-in/email', { method: 'POST', headers: json, body: JSON.stringify({ email, password: 'Password123!' }) })
    const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
    return (path: string, method = 'GET', body?: unknown) => app.request(`/api/admin${path}`, { method, headers: { ...json, cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
  }
  const asOffice = await login('office-http@example.com', 'office')
  const asOp = await login('op-http@example.com', 'operator')
  // Office must use 2FA for staff pages: enrolled, and this session unlocked with a code.
  const officeUser = await prisma.user.findUniqueOrThrow({ where: { email: 'office-http@example.com' } })
  await prisma.twoFactor.create({ data: { userId: officeUser.id, secretEnc: 'x', recoveryCodes: [], enabledAt: new Date() } })
  await prisma.session.updateMany({ where: { userId: officeUser.id }, data: { twoFactorVerifiedAt: new Date() } })
  const b = await paid(cust.id, [21], { court: 3 })

  assert.equal((await asOp('/bookings')).status, 403)
  const list = await asOffice(`/bookings?view=upcoming&q=${b.code}`)
  assert.equal(list.status, 200)
  const body = (await list.json()) as { total: number; rows: { id: string }[] }
  assert.deepEqual(body.rows.map((r) => r.id), [b.id])
  const byPhone = (await (await asOffice(`/bookings?view=all&q=081-234`)).json()) as { total: number }
  assert.ok(byPhone.total >= 1)
  assert.equal((await asOffice(`/bookings/${b.id}/cancel`, 'POST', { note: '' })).status, 400)
  const res = await asOffice(`/bookings/${b.id}/cancel`, 'POST', { note: 'Closed for an event', refund: { method: 'cash', amount: 350 } })
  assert.equal(res.status, 200)
  const d = (await res.json()) as AdminBookingDetail
  assert.deepEqual([d.booking.status, d.refundable, d.canRefund, d.canCancel], ['cancelled', 0, false, false])
  const log = await prisma.auditLog.findMany({ where: { entityId: b.id } })
  assert.deepEqual(log.map((l) => l.action), ['booking.cancel'])
  const cancelled = (await (await asOffice(`/bookings?view=cancelled`)).json()) as { rows: { id: string }[] }
  assert.ok(cancelled.rows.some((r) => r.id === b.id))
})
