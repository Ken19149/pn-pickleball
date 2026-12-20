import './setup.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { addDays, bkkToday, toInstant, type StaffDay } from '@pnpb/shared'

const { prisma } = await import('../src/db.ts')
const { app } = await import('../src/app.ts')
const { createHold } = await import('../src/lib/booking.ts')
const { createWalkin, setAttendance, staffDay, voidWalkin } = await import('../src/lib/staff.ts')
const { queueReminders } = await import('../src/lib/notify.ts')

const DAY = addDays(bkkToday(), 3) // a fixed "today" for the function tests
const at = (h: number, m = 0) => toInstant(DAY, h * 60 + m)
const slot = (courtId: number, h: number, date = DAY) => ({ courtId, date, minute: h * 60 })
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c
const mk = (id: string, role: string) => prisma.user.create({ data: { id, name: id, email: `${id}@example.com`, role, phone: '0812345678' } })

await prisma.promotion.deleteMany()
const [op1, op2, office, cust] = await Promise.all([mk('op1', 'operator'), mk('op2', 'operator'), mk('office', 'office'), mk('cust', 'customer')])
after(() => prisma.$disconnect())

const confirmPaid = (id: string) => prisma.booking.update({ where: { id }, data: { status: 'confirmed', holdExpiresAt: null, paidAt: at(16) } })

test('walk-in: the running hour and later, priced per band, paid and counted', async () => {
  const b = await createWalkin(op1.id, { slots: [slot(1, 16), slot(1, 17)], method: 'cash', name: 'Som' }, at(16, 20))
  assert.equal(b.totalAmount, 750)
  assert.ok(b.receiptNo)
  const d = await staffDay(DAY, op1, at(16, 25))
  assert.deepEqual(d.counter, { cash: 750, transfer: 0, count: 1 })
  assert.equal(d.bookings.length, 1) // two neighbouring hours = one court-time
  const x = d.bookings[0]!
  assert.deepEqual(x.customer, { name: 'Som', phone: null, shortId: null })
  assert.equal(x.attendance, 'here')
  assert.equal(x.endMinute - x.startMinute, 120)
})

test('walk-in refused: hour over, taken, other day, closed hour', async () => {
  const now = at(16, 20)
  await assert.rejects(createWalkin(op1.id, { slots: [slot(2, 15)], method: 'cash' }, now), code('SLOT_UNAVAILABLE'))
  await assert.rejects(createWalkin(op1.id, { slots: [slot(1, 17)], method: 'cash' }, now), code('SLOT_TAKEN'))
  await assert.rejects(createWalkin(op1.id, { slots: [slot(2, 17, addDays(DAY, 1))], method: 'cash' }, now), code('DATE_NOT_BOOKABLE'))
  await assert.rejects(createWalkin(op1.id, { slots: [slot(2, 23)], method: 'cash' }, now), code('SLOT_UNAVAILABLE'))
})

test('a customer choosing online and a walk-in cannot both get the court', async () => {
  const r = await Promise.allSettled([createHold(cust.id, [slot(3, 20)], { now: at(16) }), createWalkin(op1.id, { slots: [slot(3, 20)], method: 'transfer' }, at(16))])
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1)
  await Promise.all([createWalkin(op1.id, { slots: [slot(2, 21)], method: 'cash' }, at(16)), createWalkin(op2.id, { slots: [slot(2, 21)], method: 'cash' }, at(16))].map((p) => p.catch((e) => assert.ok(code('SLOT_TAKEN')(e)))))
  assert.equal(await prisma.bookingItem.count({ where: { courtId: 2, startsAt: at(21), active: true } }), 1)
})

test('undo a walk-in: own within 15 min, office any time; frees the court and the till', async () => {
  const b = await createWalkin(op1.id, { slots: [slot(2, 19)], method: 'transfer' }, at(17))
  const made = b.createdAt.getTime()
  await assert.rejects(voidWalkin(b.id, op2), code('FORBIDDEN'))
  await assert.rejects(voidWalkin(b.id, op1, new Date(made + 16 * 60_000)), code('FORBIDDEN'))
  const before = (await staffDay(DAY, op1, at(17))).counter
  await voidWalkin(b.id, office, new Date(made + 16 * 60_000))
  const d = await staffDay(DAY, op1, at(17))
  assert.equal(d.counter.transfer, before.transfer - 400)
  assert.equal(d.slots.find((s) => s.minute === 19 * 60)!.cells.find((c) => c.courtId === 2)!.state, 'free')
  await assert.rejects(voidWalkin(b.id, office), code('INVALID_STATE'))
  const own = await createWalkin(op1.id, { slots: [slot(2, 19)], method: 'cash' }, at(17))
  await voidWalkin(own.id, op1, new Date(own.createdAt.getTime() + 60_000))
})

test('attendance is per day, not for the future, and can be undone', async () => {
  const next = addDays(DAY, 1)
  const b = await prisma.booking.create({
    data: {
      code: 'BK-TEST1', userId: cust.id, status: 'confirmed', totalAmount: 700, amountDue: 700, paidAt: at(8), paymentMethod: 'test',
      items: { create: [slot(2, 10), slot(2, 10, next)].map((s) => ({ courtId: s.courtId, startsAt: toInstant(s.date, s.minute), endsAt: toInstant(s.date, s.minute + 60), price: 350, basePrice: 350, breakdown: [] })) },
    },
  })
  await assert.rejects(setAttendance(b.id, next, 'here', op1.id, at(9)), code('INVALID_STATE'))
  await assert.rejects(setAttendance(b.id, DAY, 'no_show', op1.id, at(9, 50)), code('INVALID_STATE'))
  await setAttendance(b.id, DAY, 'no_show', op1.id, at(10, 20))
  const items = await prisma.bookingItem.findMany({ where: { bookingId: b.id }, orderBy: { startsAt: 'asc' } })
  assert.deepEqual(items.map((i) => i.attendance), ['no_show', null])
  await setAttendance(b.id, DAY, null, op1.id, at(10, 30))
  assert.equal((await prisma.bookingItem.findUniqueOrThrow({ where: { id: items[0]!.id } })).attendanceAt, null)
})

test('changing a booking keeps the old hours until it is confirmed', async () => {
  const day = addDays(DAY, 2)
  const old = await createHold(cust.id, [slot(1, 10, day), slot(1, 11, day)], { now: at(16) })
  await confirmPaid(old.id)
  const next = await createHold(cust.id, [slot(1, 11, day), slot(1, 12, day)], { now: at(16, 5), replacesId: old.id })
  const items = await prisma.bookingItem.findMany({ where: { bookingId: next.id }, orderBy: { startsAt: 'asc' } })
  assert.deepEqual(items.map((i) => i.active), [false, true]) // 11:00 is still the old booking's
  assert.deepEqual([next.creditAmount, next.amountDue], [700, 0])
})

test('walk-ins get no reminder', async () => {
  const b = await createWalkin(op1.id, { slots: [slot(1, 21)], method: 'cash' }, at(9))
  assert.equal(await queueReminders(at(20)), 0)
  assert.equal(await prisma.notification.count({ where: { bookingId: b.id } }), 0)
})

test('HTTP: staff only; operator can record, check in and undo; everything is logged', async () => {
  const origin = process.env.PUBLIC_WEB_URL ?? 'http://localhost:5173'
  const today = bkkToday()
  // Open round the clock so the test works at any hour.
  await prisma.weeklyHours.updateMany({ data: { openMinute: 0, closeMinute: 1440 } })
  await prisma.priceBand.deleteMany()
  await prisma.priceBand.create({ data: { weekdays: [], startMinute: 0, endMinute: 1440, price: 350, sortOrder: 1 } })
  const login = async (email: string, role: string) => {
    const json = { 'content-type': 'application/json', origin }
    const up = await app.request('/api/auth/sign-up/email', { method: 'POST', headers: json, body: JSON.stringify({ name: role, email, password: 'Password123!' }) })
    assert.ok(up.ok, `sign-up ${up.status}`)
    await prisma.user.update({ where: { email }, data: { role, emailVerified: true } })
    const r = await app.request('/api/auth/sign-in/email', { method: 'POST', headers: json, body: JSON.stringify({ email, password: 'Password123!' }) })
    assert.ok(r.ok, `sign-in ${r.status}`)
    const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
    return (path: string, method = 'GET', body?: unknown) => app.request(`/api/admin/schedule${path}`, { method, headers: { ...json, cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
  }
  const asOp = await login('op@example.com', 'operator')
  const asCust = await login('c@example.com', 'customer')
  const minute = Math.floor(((Date.now() + 7 * 3_600_000) % 86_400_000) / 3_600_000) * 60
  const walkin = { slots: [{ courtId: 1, date: today, minute }], method: 'cash' }
  assert.equal((await asCust('/walkins', 'POST', walkin)).status, 403)
  assert.equal((await asOp('/walkins', 'POST', { ...walkin, method: 'promptpay' })).status, 400)
  const made = await asOp('/walkins', 'POST', walkin)
  assert.equal(made.status, 201)
  const { id } = (await made.json()) as { id: string }
  assert.equal((await asCust(`/bookings/${id}/attendance`, 'PUT', { date: today, attendance: 'no_show' })).status, 403)
  assert.equal((await asOp(`/bookings/${id}/attendance`, 'PUT', { date: today, attendance: 'no_show' })).status, 200)
  const day = (await (await asOp(`/day?date=${today}`)).json()) as StaffDay
  const b = day.bookings.find((x) => x.bookingId === id)!
  assert.deepEqual([b.attendance, b.canVoid, b.customer.name], ['no_show', true, null])
  assert.equal((await asOp(`/walkins/${id}/void`, 'POST', {})).status, 200)
  const log = await prisma.auditLog.findMany({ where: { entityId: id }, orderBy: { at: 'asc' } })
  assert.deepEqual(log.map((l) => l.action), ['walkin.create', 'booking.attendance', 'walkin.void'])
})
