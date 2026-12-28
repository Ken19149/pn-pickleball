import './setup.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { addDays, bkkToday, toInstant } from '@pnpb/shared'

const { prisma } = await import('../src/db.ts')
const { app } = await import('../src/app.ts')
const { ticketByStaff, staffMayTicket } = await import('../src/lib/tickets.ts')

const DAY = addDays(bkkToday(), 3)
const at = (h: number, m = 0) => toInstant(DAY, h * 60 + m)
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c
const mk = (id: string, role: string) => prisma.user.create({ data: { id, name: id, email: `${id}@example.com`, role, phone: '0812345678' } })

const [office, op, cust] = await Promise.all([mk('office', 'office'), mk('op', 'operator'), mk('cust', 'customer')])
after(() => prisma.$disconnect())

let n = 0
async function booking(userId: string | null, hours: number[], o: { paid?: boolean; court?: number } = {}) {
  const amount = hours.length * 350
  const paid = o.paid ?? true
  return prisma.booking.create({
    data: {
      code: `BK-T${++n}`,
      userId,
      source: userId ? 'online' : 'walkin',
      status: 'confirmed',
      totalAmount: amount,
      amountDue: amount,
      paidAt: paid ? at(8) : null,
      paymentMethod: paid ? 'test' : null,
      items: { create: hours.map((h) => ({ courtId: o.court ?? 1, startsAt: at(h), endsAt: at(h + 1), price: 350, basePrice: 350, breakdown: [] })) },
    },
  })
}

test('maintenance: staff turn a paid booking into a ticket, even an hour before it starts', async () => {
  const b = await booking(cust.id, [10, 11])
  assert.ok(staffMayTicket(b))
  // 09:00 on the day: far past the customer's own ticket deadline (24 h before)
  const t = await ticketByStaff(b.id, office, 'Court 1 closed for repair', at(9))
  assert.deepEqual([t.ownerId, t.hours, t.value, t.remainingHours, t.remainingValue, t.status], [cust.id, 2, 700, 2, 700, 'active'])
  const after = await prisma.booking.findUniqueOrThrow({ where: { id: b.id }, include: { items: true } })
  assert.deepEqual([after.status, after.cancelReason, after.cancelNote, after.cancelledById], ['ticket', 'staff_ticket', 'Court 1 closed for repair', office.id])
  assert.ok(after.items.every((i) => !i.active), 'courts are free again')
  // No money moves
  assert.equal(await prisma.refund.count({ where: { bookingId: b.id } }), 0)
  // The customer is told (email here: this test customer has no LINE login)
  assert.equal(await prisma.notification.count({ where: { bookingId: b.id, event: 'booking.ticket' } }), 1)
  // Only once
  await assert.rejects(ticketByStaff(b.id, office, 'again', at(9)), code('INVALID_STATE'))
})

test('works with tickets switched off for customers', async () => {
  await prisma.setting.upsert({ where: { key: 'booking.rules' }, create: { key: 'booking.rules', value: { ticketsEnabled: false } }, update: { value: { ticketsEnabled: false } } })
  try {
    const b = await booking(cust.id, [14], { court: 2 })
    const t = await ticketByStaff(b.id, office, 'Lights broken', at(9))
    assert.equal(t.hours, 1)
  } finally {
    await prisma.setting.delete({ where: { key: 'booking.rules' } })
  }
})

test('not for operators, walk-ins or unpaid bookings', async () => {
  const b = await booking(cust.id, [15], { court: 3 })
  await assert.rejects(ticketByStaff(b.id, op, 'x'), code('FORBIDDEN'))

  const walkin = await booking(null, [16], { court: 3 })
  assert.equal(staffMayTicket(walkin), false)
  await assert.rejects(ticketByStaff(walkin.id, office, 'x'), code('TICKET_NOT_ALLOWED'))

  const unpaid = await booking(cust.id, [17], { court: 3, paid: false })
  assert.equal(staffMayTicket(unpaid), false)
  await assert.rejects(ticketByStaff(unpaid.id, office, 'x'), code('TICKET_NOT_ALLOWED'))
})

test('Stripe webhook: a call without a signature is refused but does not mark the webhook failing', async () => {
  await prisma.heartbeat.deleteMany({ where: { name: 'webhook.stripe' } })
  const res = await app.request('/api/webhooks/stripe', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })
  assert.equal(res.status, 400)
  assert.equal(await prisma.heartbeat.count({ where: { name: 'webhook.stripe', lastErrorAt: { not: null } } }), 0)
  // A wrong signature still shows (wrong webhook secret)
  const bad = await app.request('/api/webhooks/stripe', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=00' } })
  assert.equal(bad.status, 400)
  assert.equal(await prisma.heartbeat.count({ where: { name: 'webhook.stripe', lastErrorAt: { not: null } } }), 1)
})
