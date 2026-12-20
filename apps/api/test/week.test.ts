import './setup.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { addDays, bkkToday, toInstant, weekdayOf } from '@pnpb/shared'

const { prisma } = await import('../src/db.ts')
const { app } = await import('../src/app.ts')
const { createStaffBooking, staffWeek } = await import('../src/lib/staff.ts')

const mk = (id: string, role: string) => prisma.user.create({ data: { id, name: id, email: `${id}@example.com`, role, phone: '0812345678' } })
const [office, member] = await Promise.all([mk('office', 'office'), mk('member', 'customer')])
after(() => prisma.$disconnect())

const FROM = addDays(bkkToday(), 30)
const slot = (courtId: number, h: number, day = 0) => ({ courtId, date: addDays(FROM, day), minute: h * 60 })

test('week: booked and blocked courts per hour, closed days, unpaid count', async () => {
  await createStaffBooking(office.id, { userId: member.id, slots: [slot(1, 10), slot(2, 10), slot(1, 11)], payment: 'later' })
  await createStaffBooking(office.id, { userId: member.id, slots: [slot(3, 18, 1)], payment: 'cash' })
  await prisma.courtBlock.create({ data: { courtId: 2, startsAt: toInstant(addDays(FROM, 1), 7 * 60), endsAt: toInstant(addDays(FROM, 1), 9 * 60), reason: 'net', createdById: office.id } })
  await prisma.dateOverride.create({ data: { date: new Date(`${addDays(FROM, 2)}T00:00:00Z`), closed: true } })

  const w = await staffWeek(FROM)
  assert.equal(w.days.length, 7)
  assert.deepEqual(w.days.map((d) => d.date), Array.from({ length: 7 }, (_, i) => addDays(FROM, i)))
  assert.equal(w.courts.length, 3)

  const [d0, d1, d2] = w.days
  assert.equal(d0!.openMinute, 7 * 60)
  assert.equal(d0!.hours.length, 15)
  assert.deepEqual(d0!.hours.find((h) => h.minute === 600), { minute: 600, booked: [1, 2], blocked: [] })
  assert.deepEqual(d0!.hours.find((h) => h.minute === 660)!.booked, [1])
  assert.equal(d0!.bookedHours, 3)
  assert.equal(d0!.openHours, 45)
  assert.equal(d0!.unpaid, 1)

  assert.deepEqual(d1!.hours.find((h) => h.minute === 420), { minute: 420, booked: [], blocked: [2] })
  assert.deepEqual(d1!.hours.find((h) => h.minute === 1080)!.booked, [3])
  assert.equal(d1!.openHours, 43)
  assert.equal(d1!.unpaid, 0)

  assert.equal(d2!.open, false)
  assert.deepEqual(d2!.hours, [])
})

test('HTTP: operators see the week, defaulting to this week from Monday; customers do not', async () => {
  const origin = process.env.PUBLIC_WEB_URL ?? 'http://localhost:5173'
  const json = { 'content-type': 'application/json', origin }
  const login = async (email: string, role: string) => {
    await app.request('/api/auth/sign-up/email', { method: 'POST', headers: json, body: JSON.stringify({ name: role, email, password: 'Password123!' }) })
    await prisma.user.update({ where: { email }, data: { role, emailVerified: true } })
    const r = await app.request('/api/auth/sign-in/email', { method: 'POST', headers: json, body: JSON.stringify({ email, password: 'Password123!' }) })
    return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  }
  const op = await login('op@example.com', 'operator')
  const cust = await login('c@example.com', 'customer')
  const r = await app.request('/api/admin/schedule/week', { headers: { cookie: op } })
  assert.equal(r.status, 200)
  const w = (await r.json()) as { from: string; days: unknown[] }
  assert.equal(weekdayOf(w.from), 1)
  assert.ok(w.from <= bkkToday() && bkkToday() <= addDays(w.from, 6))
  assert.equal(w.days.length, 7)
  assert.equal((await app.request(`/api/admin/schedule/week?from=${FROM}`, { headers: { cookie: op } })).status, 200)
  assert.equal((await app.request('/api/admin/schedule/week?from=nope', { headers: { cookie: op } })).status, 400)
  assert.equal((await app.request('/api/admin/schedule/week', { headers: { cookie: cust } })).status, 403)
})
