import './setup.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { addDays, bkkToday, toInstant, weekdayOf } from '@pnpb/shared'

const { prisma } = await import('../src/db.ts')
const { app } = await import('../src/app.ts')
const { dashboard } = await import('../src/lib/dashboard.ts')
after(() => prisma.$disconnect())

// A Wednesday at least a week away, 12:00 Bangkok: Monday and Tuesday are in the same week.
let DAY = addDays(bkkToday(), 7)
while (weekdayOf(DAY) !== 3) DAY = addDays(DAY, 1)
const at = (h: number, m = 0, d = DAY) => toInstant(d, h * 60 + m)
const NOW = at(12)

await prisma.weeklyHours.updateMany({ data: { openMinute: 7 * 60, closeMinute: 22 * 60 } })
const mkUser = (id: string) => prisma.user.create({ data: { id, name: id, email: `${id}@example.com`, role: 'customer', phone: '0811111111' } })
const [cust, other] = await Promise.all([mkUser('cust'), mkUser('other')])
let n = 0
async function booking(o: { userId?: string | null; court: number; from: Date; to: Date; status?: string; source?: string; pay?: { provider: string; method: string; amount: number; at: Date; testMode?: boolean }; attendance?: string }) {
  return prisma.booking.create({
    data: {
      code: `BK-D${++n}`,
      userId: o.userId === undefined ? cust.id : o.userId,
      source: o.source ?? 'online',
      status: o.status ?? 'confirmed',
      totalAmount: o.pay?.amount ?? 0,
      amountDue: o.pay?.amount ?? 0,
      paidAt: o.pay?.at,
      items: { create: { courtId: o.court, startsAt: o.from, endsAt: o.to, price: 0, basePrice: 0, breakdown: [], active: (o.status ?? 'confirmed') === 'confirmed', attendance: o.attendance } },
      ...(o.pay ? { payments: { create: { provider: o.pay.provider, method: o.pay.method, amount: o.pay.amount, status: 'succeeded', paidAt: o.pay.at, testMode: o.pay.testMode ?? false } } } : {}),
    },
  })
}

// Today: court 1 10–12 online (did not come), court 2 13–14 walk-in, court 3 blocked all day.
await booking({ court: 1, from: at(10), to: at(12), attendance: 'no_show', pay: { provider: 'stripe', method: 'promptpay', amount: 700, at: at(9) } })
const walkin = await booking({ userId: null, source: 'walkin', court: 2, from: at(13), to: at(14), pay: { provider: 'manual', method: 'cash', amount: 350, at: at(11) } })
await prisma.courtBlock.create({ data: { courtId: 3, startsAt: at(0), endsAt: at(24), reason: 'repair' } })
// Yesterday (same week): transfer. Test payment: not money. A cash refund today.
await booking({ court: 1, from: at(18, 0, addDays(DAY, -1)), to: at(19, 0, addDays(DAY, -1)), pay: { provider: 'manual', method: 'transfer', amount: 350, at: at(18, 0, addDays(DAY, -1)) } })
await booking({ userId: other.id, court: 2, from: at(8), to: at(9), pay: { provider: 'fake', method: 'test', amount: 400, at: at(7), testMode: true } })
await prisma.refund.create({ data: { bookingId: walkin.id, provider: 'manual', method: 'cash', amount: 100, status: 'succeeded', createdAt: at(11, 30), doneAt: at(11, 30) } })
// The member who did not come has another booking in two days; money arrived for a hold that ran out.
const later = await booking({ court: 1, from: at(9, 0, addDays(DAY, 2)), to: at(10, 0, addDays(DAY, 2)), pay: { provider: 'stripe', method: 'promptpay', amount: 350, at: at(8) } })
const orphan = await booking({ userId: other.id, court: 2, from: at(20), to: at(21), status: 'expired', pay: { provider: 'stripe', method: 'promptpay', amount: 400, at: at(11) } })

test('today: open court-hours less the blocked court, booked and walk-in hours, attendance', async () => {
  const d = await dashboard(NOW)
  assert.equal(d.today, DAY)
  assert.deepEqual(d.days[0], { date: DAY, open: true, openHours: 30, bookedHours: 4, walkinHours: 1 }) // 10–12, 13–14, 8–9 (test)
  assert.deepEqual(d.todayCounts, { bookings: 3, here: 0, noShow: 1, notMarked: 1 }) // 8–9 started, not marked
  assert.equal(d.days.length, 7)
})

test('money: by method, refunds off, test payments apart; week starts Monday', async () => {
  const { week, lastWeek } = (await dashboard(NOW)).money
  assert.deepEqual(
    { promptpay: week.promptpay, cash: week.cash, transfer: week.transfer, refunded: week.refunded, net: week.net, test: week.test, bookings: week.bookings },
    { promptpay: 1450, cash: 350, transfer: 350, refunded: 100, net: 2050, test: 400, bookings: 5 },
  )
  assert.equal(week.from, addDays(DAY, -2))
  assert.equal(lastWeek.net, 0)
  const daily = (await dashboard(NOW)).daily
  assert.equal(daily.at(-1)!.net, 1450 + 350 - 100)
})

test('may not come, and money for a booking that was not confirmed', async () => {
  const d = await dashboard(NOW)
  assert.deepEqual(d.risk.map((r) => [r.code, r.noShows]), [[later.code, 1]])
  assert.deepEqual(d.attention.paidNotConfirmed, [{ bookingId: orphan.id, code: orphan.code, amount: 400 }])
  // Busy hours count hours already played: 8–9 and 10–12 today, 18–19 yesterday.
  const h = Object.fromEntries(d.hours.map((x) => [x.minute / 60, x.bookedHours]))
  assert.deepEqual([h[7], h[8], h[10], h[11], h[13], h[18], h[21]], [0, 1, 1, 1, 0, 1, 0])
})

test('HTTP: office only', async () => {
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
  const office = await login('office@example.com', 'office')
  assert.equal((await app.request('/api/admin/dashboard', { headers: { origin, cookie: op } })).status, 403)
  const r = await app.request('/api/admin/dashboard', { headers: { origin, cookie: office } })
  assert.equal(r.status, 200)
  assert.ok(Array.isArray(((await r.json()) as { days: unknown[] }).days))
})
