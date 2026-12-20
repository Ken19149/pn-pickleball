/**
 * Staff area → Dashboard (SPEC §12 Admin): how full the courts are, money taken,
 * members who did not come before, and things that need a person. Bangkok dates;
 * weeks start on Monday. Only confirmed bookings count as booked.
 */
import { SLOT_MINUTES, addDays, bkkToday, formatShortId, fromInstant, toInstant, weekdayOf, type DashboardDto, type DashboardMoney, type Ymd } from '@pnpb/shared'
import { prisma } from '../db.ts'
import { activeCourts, hoursFor } from './booking.ts'

const H = 3_600_000
const dayStart = (d: Ymd) => toInstant(d, 0)
const overlapMs = (a0: Date, a1: Date, b0: Date, b1: Date) => Math.max(0, Math.min(a1.getTime(), b1.getTime()) - Math.max(a0.getTime(), b0.getTime()))
const round1 = (n: number) => Math.round(n * 10) / 10

/** Payments with method 'test' or from the test stand-in are not real money. */
const isTest = (p: { provider: string; method: string; testMode: boolean }) => p.testMode || p.provider === 'fake' || p.method === 'test'

async function days(today: Ymd, n: number) {
  const courts = (await activeCourts()).map((c) => c.id)
  const from = dayStart(today)
  const to = dayStart(addDays(today, n))
  const [items, blocks] = await Promise.all([
    prisma.bookingItem.findMany({
      where: { active: true, booking: { status: 'confirmed' }, courtId: { in: courts }, startsAt: { lt: to }, endsAt: { gt: from } },
      select: { startsAt: true, endsAt: true, booking: { select: { source: true } } },
    }),
    prisma.courtBlock.findMany({ where: { startsAt: { lt: to }, endsAt: { gt: from } } }),
  ])
  const out: DashboardDto['days'] = []
  for (let i = 0; i < n; i++) {
    const date = addDays(today, i)
    const h = await hoursFor(date)
    if (!h) {
      out.push({ date, open: false, openHours: 0, bookedHours: 0, walkinHours: 0 })
      continue
    }
    const [o0, o1] = [toInstant(date, h.open), toInstant(date, h.close)]
    const blocked = blocks.reduce((ms, b) => ms + overlapMs(b.startsAt, b.endsAt, o0, o1) * (b.courtId == null ? courts.length : courts.includes(b.courtId) ? 1 : 0), 0)
    let booked = 0
    let walkin = 0
    for (const it of items) {
      const ms = overlapMs(it.startsAt, it.endsAt, o0, o1)
      booked += ms
      if (it.booking.source === 'walkin') walkin += ms
    }
    const openHours = Math.max(0, ((h.close - h.open) / 60) * courts.length - blocked / H)
    out.push({ date, open: true, openHours: round1(openHours), bookedHours: round1(booked / H), walkinHours: round1(walkin / H) })
  }
  return out
}

async function todayCounts(today: Ymd, now: Date): Promise<DashboardDto['todayCounts']> {
  const items = await prisma.bookingItem.findMany({
    where: { active: true, booking: { status: 'confirmed' }, startsAt: { gte: dayStart(today), lt: dayStart(addDays(today, 1)) } },
    select: { bookingId: true, attendance: true, startsAt: true },
  })
  const ids = (f: (i: (typeof items)[number]) => boolean) => new Set(items.filter(f).map((i) => i.bookingId)).size
  return {
    bookings: ids(() => true),
    here: ids((i) => i.attendance === 'here'),
    noShow: ids((i) => i.attendance === 'no_show'),
    notMarked: ids((i) => i.attendance == null && i.startsAt <= now),
  }
}

type Pay = { bookingId: string; provider: string; method: string; testMode: boolean; amount: number; paidAt: Date | null }
type Ref = { provider: string; method: string; amount: number; createdAt: Date }

function money(from: Ymd, to: Ymd, pays: Pay[], refs: Ref[]): DashboardMoney {
  const [a, b] = [dayStart(from), dayStart(addDays(to, 1))]
  const inP = pays.filter((p) => p.paidAt && p.paidAt >= a && p.paidAt < b)
  const real = inP.filter((p) => !isTest(p))
  const sum = (m: string) => real.filter((p) => p.method === m).reduce((n, p) => n + p.amount, 0)
  const refunded = refs.filter((r) => r.createdAt >= a && r.createdAt < b && r.provider !== 'fake' && r.method !== 'test').reduce((n, r) => n + r.amount, 0)
  const [promptpay, cash, transfer] = [sum('promptpay'), sum('cash'), sum('transfer')]
  return {
    from,
    to,
    promptpay,
    cash,
    transfer,
    test: inP.filter(isTest).reduce((n, p) => n + p.amount, 0),
    refunded,
    net: promptpay + cash + transfer - refunded,
    bookings: new Set(real.map((p) => p.bookingId)).size,
  }
}

export async function dashboard(now = new Date()): Promise<DashboardDto> {
  const today = bkkToday(now)
  const weekStart = addDays(today, -((weekdayOf(today) + 6) % 7)) // Monday
  const monthStart = `${today.slice(0, 8)}01` as Ymd
  const lastMonthStart = (() => {
    const [y, m] = today.split('-').map(Number) as [number, number]
    return `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}-01` as Ymd
  })()
  const earliest = [lastMonthStart, addDays(weekStart, -7), addDays(today, -29)].sort()[0]!

  const [week7, counts, pays, refs, hourItems, upcoming, refundsWaiting, refundsFailed, orphans, messagesFailed, members, newMembers] = await Promise.all([
    days(today, 7),
    todayCounts(today, now),
    prisma.payment.findMany({ where: { status: 'succeeded', paidAt: { gte: dayStart(earliest) } }, select: { bookingId: true, provider: true, method: true, testMode: true, amount: true, paidAt: true } }),
    prisma.refund.findMany({ where: { status: { not: 'failed' }, createdAt: { gte: dayStart(earliest) } }, select: { provider: true, method: true, amount: true, createdAt: true } }),
    prisma.bookingItem.findMany({
      where: { active: true, booking: { status: 'confirmed' }, startsAt: { gte: dayStart(addDays(today, -28)), lt: now } },
      select: { startsAt: true, endsAt: true },
    }),
    prisma.booking.findMany({
      where: { status: 'confirmed', userId: { not: null }, items: { some: { active: true, startsAt: { gte: now, lt: dayStart(addDays(today, 7)) } } } },
      select: { id: true, code: true, userId: true, user: { select: { id: true, name: true, phone: true, shortId: true } }, items: { where: { active: true }, select: { startsAt: true }, orderBy: { startsAt: 'asc' } } },
    }),
    prisma.refund.count({ where: { status: 'pending' } }),
    prisma.refund.count({ where: { status: 'failed', createdAt: { gte: dayStart(addDays(today, -30)) } } }),
    // Paid, but the hold had run out and the courts were taken (payments.ts "orphaned").
    prisma.booking.findMany({
      where: { payments: { some: { status: 'succeeded' } }, OR: [{ status: 'expired' }, { status: 'cancelled', cancelReason: { notIn: ['staff', 'replaced'] } }] },
      select: { id: true, code: true, payments: { where: { status: 'succeeded' }, select: { amount: true } }, refunds: { where: { status: { not: 'failed' } }, select: { amount: true } } },
      take: 50,
    }),
    prisma.notification.count({ where: { status: 'failed', createdAt: { gte: dayStart(addDays(today, -7)) } } }),
    prisma.user.count({ where: { role: 'customer', status: 'active' } }),
    prisma.user.count({ where: { role: 'customer', createdAt: { gte: dayStart(monthStart) } } }),
  ])

  // Busy hours: every booked hour, by the hour it starts.
  const byHour = new Map<number, number>()
  for (const it of hourItems) {
    for (let t = it.startsAt.getTime(); t < it.endsAt.getTime(); t += SLOT_MINUTES * 60_000) {
      const m = Math.floor(fromInstant(new Date(t)).minute / 60) * 60
      byHour.set(m, (byHour.get(m) ?? 0) + SLOT_MINUTES / 60)
    }
  }
  // Every hour the club opens on some weekday, so quiet hours show as empty.
  const weekly = await prisma.weeklyHours.findMany({ where: { openMinute: { not: null } } })
  const firstHour = Math.min(...weekly.map((w) => w.openMinute!), ...byHour.keys())
  const lastHour = Math.max(...weekly.map((w) => w.closeMinute! - 60), ...byHour.keys())
  const hours = Number.isFinite(firstHour)
    ? Array.from({ length: Math.floor((lastHour - firstHour) / 60) + 1 }, (_, i) => {
        const minute = Math.floor(firstHour / 60) * 60 + i * 60
        return { minute, bookedHours: round1(byHour.get(minute) ?? 0) }
      })
    : []

  // Members who did not come before, with a booking in the next 7 days.
  const userIds = [...new Set(upcoming.map((b) => b.userId!))]
  const history = userIds.length
    ? await prisma.bookingItem.findMany({
        where: { startsAt: { lt: now }, booking: { userId: { in: userIds }, status: { in: ['confirmed', 'completed', 'no_show'] } } },
        select: { bookingId: true, attendance: true, booking: { select: { userId: true } } },
      })
    : []
  const stats = new Map<string, { noShow: Set<string>; played: Set<string> }>()
  for (const h of history) {
    const s = stats.get(h.booking.userId!) ?? { noShow: new Set(), played: new Set() }
    ;(h.attendance === 'no_show' ? s.noShow : s.played).add(h.bookingId)
    stats.set(h.booking.userId!, s)
  }
  const risk: DashboardDto['risk'] = upcoming
    .filter((b) => b.user && (stats.get(b.userId!)?.noShow.size ?? 0) > 0)
    .map((b) => {
      const s = stats.get(b.userId!)!
      const first = fromInstant(b.items[0]!.startsAt)
      return {
        bookingId: b.id,
        code: b.code,
        date: first.ymd,
        startMinute: first.minute,
        customer: { id: b.user!.id, name: b.user!.name, phone: b.user!.phone, shortId: formatShortId(b.user!.shortId) },
        noShows: s.noShow.size,
        played: [...s.played].filter((id) => !s.noShow.has(id)).length,
      }
    })
    .sort((x, y) => x.date.localeCompare(y.date) || x.startMinute - y.startMinute)

  const daily = Array.from({ length: 30 }, (_, i) => {
    const d = addDays(today, i - 29)
    return { date: d, net: money(d, d, pays, refs).net }
  })

  return {
    today,
    days: week7,
    todayCounts: counts,
    money: {
      week: money(weekStart, today, pays, refs),
      lastWeek: money(addDays(weekStart, -7), addDays(weekStart, -1), pays, refs),
      month: money(monthStart, today, pays, refs),
      lastMonth: money(lastMonthStart, addDays(monthStart, -1), pays, refs),
    },
    daily,
    hours,
    risk,
    attention: {
      refundsWaiting,
      refundsFailed,
      paidNotConfirmed: orphans
        .map((b) => ({ bookingId: b.id, code: b.code, amount: b.payments.reduce((n, p) => n + p.amount, 0) - b.refunds.reduce((n, r) => n + r.amount, 0) }))
        .filter((b) => b.amount > 0),
      messagesFailed,
    },
    members: { total: members, newThisMonth: newMembers },
  }
}
