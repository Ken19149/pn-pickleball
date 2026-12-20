import './setup.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { addDays, bkkToday } from '@pnpb/shared'

const { prisma } = await import('../src/db.ts')
const { app } = await import('../src/app.ts')
const { bookingDto, bookingInclude, createHold } = await import('../src/lib/booking.ts')
const { createStaffBooking, staffDay, takePayment } = await import('../src/lib/staff.ts')
const { convertToTicket } = await import('../src/lib/tickets.ts')

const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c
const mk = (id: string, role: string, status = 'active') => prisma.user.create({ data: { id, name: id, email: `${id}@example.com`, role, status, phone: '0812345678' } })
await prisma.promotion.deleteMany()
const [office, member, gone] = await Promise.all([mk('office', 'office'), mk('member', 'customer'), mk('gone', 'customer', 'deactivated')])
after(() => prisma.$disconnect())

// Well past the customers' booking window (daysAhead), so staff can book further out.
const FAR = addDays(bkkToday(), 100)
const slot = (courtId: number, h: number, date = FAR) => ({ courtId, date, minute: h * 60 })
const dto = async (id: string) => bookingDto((await prisma.booking.findUniqueOrThrow({ where: { id }, include: bookingInclude }))!)

test('pays at the counter: confirmed, not paid, no change or ticket until paid; the member is told', async () => {
  const b = await createStaffBooking(office.id, { userId: member.id, slots: [slot(1, 10), slot(1, 18)], payment: 'later', note: 'called' })
  assert.equal(b.status, 'confirmed')
  assert.equal(b.source, 'staff')
  assert.equal(b.totalAmount, 750)
  assert.equal(b.paidAt, null)
  assert.equal(b.receiptNo, null)
  assert.equal(await prisma.payment.count({ where: { bookingId: b.id } }), 0)
  assert.equal(await prisma.notification.count({ where: { bookingId: b.id, event: 'booking.confirmed' } }), 1)
  const d = await dto(b.id)
  assert.equal(d.canChange, false)
  assert.equal(d.canTicket, false)
  await assert.rejects(convertToTicket(b.id, member.id), code('TICKET_NOT_ALLOWED'))
  await assert.rejects(createHold(member.id, [slot(2, 10, addDays(bkkToday(), 2))], { replacesId: b.id }), code('CHANGE_NOT_ALLOWED'))
  const day = await staffDay(FAR, office)
  assert.ok(day.bookings.every((x) => x.unpaid))

  // the counter takes the money on the day
  const paid = await takePayment(b.id, 'cash')
  assert.ok(paid.paidAt)
  assert.ok(paid.receiptNo)
  assert.equal(paid.paymentMethod, 'cash')
  assert.deepEqual(await prisma.payment.findMany({ where: { bookingId: b.id }, select: { provider: true, method: true, amount: true, status: true } }), [{ provider: 'manual', method: 'cash', amount: 750, status: 'succeeded' }])
  await assert.rejects(takePayment(b.id, 'cash'), code('INVALID_STATE'))
  assert.ok((await staffDay(FAR, office)).bookings.every((x) => !x.unpaid))
})

test('paid now: receipt and payment at once', async () => {
  const b = await createStaffBooking(office.id, { userId: member.id, slots: [slot(2, 9)], payment: 'transfer' })
  assert.ok(b.paidAt)
  assert.ok(b.receiptNo)
  assert.equal(b.paymentMethod, 'transfer')
  assert.equal((await dto(b.id)).canTicket, true)
})

test('refused: taken, past, too far, deactivated member', async () => {
  await assert.rejects(createStaffBooking(office.id, { userId: member.id, slots: [slot(2, 9)], payment: 'later' }), code('SLOT_TAKEN'))
  await assert.rejects(createStaffBooking(office.id, { userId: member.id, slots: [slot(1, 8, addDays(bkkToday(), -1))], payment: 'later' }), code('DATE_NOT_BOOKABLE'))
  await assert.rejects(createStaffBooking(office.id, { userId: member.id, slots: [slot(1, 8, addDays(bkkToday(), 400))], payment: 'later' }), code('DATE_NOT_BOOKABLE'))
  await assert.rejects(createStaffBooking(office.id, { userId: gone.id, slots: [slot(3, 8)], payment: 'later' }), code('NOT_FOUND'))
})

test('HTTP: office books, the counter takes the payment but cannot book for members', async () => {
  const origin = process.env.PUBLIC_WEB_URL ?? 'http://localhost:5173'
  const json = { 'content-type': 'application/json', origin }
  const login = async (email: string, role: string) => {
    await app.request('/api/auth/sign-up/email', { method: 'POST', headers: json, body: JSON.stringify({ name: role, email, password: 'Password123!' }) })
    const u = await prisma.user.update({ where: { email }, data: { role, emailVerified: true } })
    const r = await app.request('/api/auth/sign-in/email', { method: 'POST', headers: json, body: JSON.stringify({ email, password: 'Password123!' }) })
    if (role === 'office') {
      await prisma.twoFactor.create({ data: { userId: u.id, secretEnc: 'x', recoveryCodes: [], enabledAt: new Date() } })
      await prisma.session.updateMany({ where: { userId: u.id }, data: { twoFactorVerifiedAt: new Date() } })
    }
    return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  }
  const op = await login('op@example.com', 'operator')
  const off = await login('office2@example.com', 'office')
  const body = JSON.stringify({ userId: member.id, slots: [slot(3, 12)], payment: 'later' })
  assert.equal((await app.request('/api/admin/schedule/bookings', { method: 'POST', headers: { ...json, cookie: op }, body })).status, 403)
  const r = await app.request('/api/admin/schedule/bookings', { method: 'POST', headers: { ...json, cookie: off }, body })
  assert.equal(r.status, 201)
  const { id } = (await r.json()) as { id: string }
  assert.ok(await prisma.auditLog.findFirst({ where: { action: 'booking.staff_create', entityId: id } }))
  const p = await app.request(`/api/admin/schedule/bookings/${id}/payment`, { method: 'POST', headers: { ...json, cookie: op }, body: JSON.stringify({ method: 'transfer' }) })
  assert.equal(p.status, 200)
  assert.ok((await prisma.booking.findUniqueOrThrow({ where: { id } })).paidAt)
})
