import './setup.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'

const { prisma } = await import('../src/db.ts')
const { app } = await import('../src/app.ts')
const { beat, resetBeats } = await import('../src/lib/heartbeat.ts')
const { setSetting } = await import('../src/lib/settings.ts')
const { systemStatus } = await import('../src/lib/system.ts')
after(() => prisma.$disconnect())

test('heartbeat: a failure is kept until the next success; successes are throttled', async () => {
  resetBeats()
  await beat('job.holds')
  const first = await prisma.heartbeat.findUniqueOrThrow({ where: { name: 'job.holds' } })
  await beat('job.holds') // within 30 s of a success: not written
  assert.equal((await prisma.heartbeat.findUniqueOrThrow({ where: { name: 'job.holds' } })).lastAt.getTime(), first.lastAt.getTime())
  await beat('job.holds', new Error('database went away'))
  let h = await prisma.heartbeat.findUniqueOrThrow({ where: { name: 'job.holds' } })
  assert.equal(h.lastError, 'database went away')
  assert.ok(h.lastErrorAt! >= h.lastOkAt!)
  await beat('job.holds') // first success after a failure: written at once
  h = await prisma.heartbeat.findUniqueOrThrow({ where: { name: 'job.holds' } })
  assert.ok(h.lastOkAt! >= h.lastErrorAt!)
})

test('status: database, jobs, messages, payment mode (never the key)', async () => {
  const u = await prisma.user.create({ data: { id: 'm', name: 'm', email: 'm@example.com', role: 'customer' } })
  const b = await prisma.booking.create({ data: { code: 'BK-S1', userId: u.id, source: 'online', status: 'confirmed', totalAmount: 0, amountDue: 0 } })
  await prisma.notification.createMany({
    data: [
      { userId: u.id, bookingId: b.id, event: 'booking.confirmed', channel: 'line', status: 'sent', sentAt: new Date() },
      { userId: u.id, bookingId: b.id, event: 'booking.reminder', channel: 'line', status: 'failed', error: 'LINE 403: not a friend' },
      { userId: u.id, bookingId: b.id, event: 'booking.confirmed', channel: 'email', status: 'pending', sendAfter: new Date(Date.now() - 600_000) },
    ],
  })
  await setSetting('stripe.secretKey', 'rk_live_secretvalue', null)
  const s = await systemStatus()
  assert.equal(s.db.ok, true)
  assert.ok(s.db.sizeBytes! > 0)
  assert.deepEqual(s.heartbeats.map((h) => h.name), ['job.holds'])
  assert.equal(s.line.sent24h, 1)
  assert.equal(s.line.failed24h, 1)
  assert.equal(s.line.lastError, 'LINE 403: not a friend')
  assert.equal(s.email.pending, 1)
  assert.ok(s.email.oldestPendingAt)
  assert.equal(s.payments.mode, 'live')
  assert.ok(!JSON.stringify(s).includes('secretvalue'))
})

test('HTTP: office and admin, not the counter', async () => {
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
  assert.equal((await app.request('/api/admin/system', { headers: { origin, cookie: await login('op@example.com', 'operator') } })).status, 403)
  const r = await app.request('/api/admin/system', { headers: { origin, cookie: await login('office@example.com', 'office') } })
  assert.equal(r.status, 200)
  assert.equal(((await r.json()) as { db: { ok: boolean } }).db.ok, true)
})
