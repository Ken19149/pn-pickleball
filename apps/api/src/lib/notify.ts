/**
 * Customer messages (SPEC §9): booking confirmed / changed / cancelled by the club and
 * refund given (LINE + email), and a reminder before play (LINE). Messages are queued in the Notification table and sent by the worker,
 * with retries. Each event/channel can be switched off in Admin → Integrations.
 */
import {
  DEFAULT_LOCALE,
  STAFF_ROLES,
  formatReceiptNo,
  formatShortId,
  fromInstant,
  fmtMinute,
  isLocale,
  isPlaceholderEmail,
  type Locale,
  type Localized,
  type Role,
  type TextKey,
} from '@pnpb/shared'
import type { Booking, BookingItem, Court, Notification, Refund, Ticket, User } from '../generated/prisma/client.ts'
import { prisma } from '../db.ts'
import { env } from '../env.ts'
import { SendError, pushLine } from './line.ts'
import { renderMail, sendMail } from './mail.ts'
import { getSetting } from './settings.ts'
import { serverText } from './texts.ts'

export type NotifyEvent = 'booking.confirmed' | 'booking.changed' | 'booking.reminder' | 'booking.cancelled' | 'booking.refunded' | 'booking.ticket'
/** Which on/off setting covers each event (a change uses the confirmation switches, a refund or staff ticket the cancellation ones). */
const SETTING_NAME: Record<NotifyEvent, string> = {
  'booking.confirmed': 'confirmed',
  'booking.changed': 'confirmed',
  'booking.reminder': 'reminder',
  'booking.cancelled': 'cancelled',
  'booking.refunded': 'cancelled',
  'booking.ticket': 'cancelled',
}
const TITLE: Record<NotifyEvent, [TextKey, TextKey]> = {
  'booking.confirmed': ['msg.confirmed.title', 'msg.confirmed.body'],
  'booking.changed': ['msg.changed.title', 'msg.changed.body'],
  'booking.reminder': ['msg.reminder.title', 'msg.reminder.body'],
  'booking.cancelled': ['msg.cancelled.title', 'msg.cancelled.body'],
  'booking.refunded': ['msg.refunded.title', 'msg.refunded.body'],
  'booking.ticket': ['msg.ticket.title', 'msg.ticket.body'],
}
const SUBJECT: Partial<Record<NotifyEvent, TextKey>> = {
  'booking.confirmed': 'email.confirmed.subject',
  'booking.changed': 'email.changed.subject',
  'booking.cancelled': 'email.cancelled.subject',
  'booking.refunded': 'email.refunded.subject',
  'booking.ticket': 'email.ticket.subject',
}
/** The booking must still be in this state when the message goes out. */
const NEEDS_STATUS: Partial<Record<NotifyEvent, string>> = {
  'booking.confirmed': 'confirmed',
  'booking.changed': 'confirmed',
  'booking.reminder': 'confirmed',
  'booking.cancelled': 'cancelled',
  'booking.ticket': 'ticket',
}
const on = async (key: string) => (await getSetting(key)) !== 'false'

const withDetails = {
  user: { include: { accounts: { select: { providerId: true, accountId: true } } } },
  items: { include: { court: true } },
  refunds: { where: { status: { not: 'failed' } } },
  createdTicket: true,
} as const
type FullBooking = Booking & { userId: string } & { user: User & { accounts: { providerId: string; accountId: string }[] }; items: (BookingItem & { court: Court })[]; refunds: Refund[]; createdTicket: Ticket | null }

/** Null when the booking is gone or is a walk-in: without an account there is nobody to message. */
async function loadBooking(id: string): Promise<FullBooking | null> {
  const b = await prisma.booking.findUnique({ where: { id }, include: withDetails })
  return b?.user && b.userId ? { ...b, user: b.user, userId: b.userId } : null
}

const lineIdOf = (u: FullBooking['user']) => u.accounts.find((a) => a.providerId === 'line')?.accountId ?? null

// ------------------------------------------------------------------ queue

export async function queueBookingNotification(bookingId: string, event: NotifyEvent) {
  const b = await loadBooking(bookingId)
  if (!b) return
  const channels: ('line' | 'email')[] = []
  if (lineIdOf(b.user) && (await on(`notify.${SETTING_NAME[event]}.line`))) channels.push('line')
  if (event !== 'booking.reminder' && !isPlaceholderEmail(b.user.email) && (await on(`notify.${SETTING_NAME[event]}.email`))) channels.push('email')
  if (!channels.length) return
  await prisma.notification.createMany({ data: channels.map((channel) => ({ userId: b.userId, bookingId, event, channel })), skipDuplicates: true })
}

/** Worker, every minute: queue a LINE reminder N hours before the first hour of play. */
export async function queueReminders(now = new Date()) {
  if (!(await on('notify.reminder.line'))) return 0
  const hours = Math.min(48, Math.max(1, Number(await getSetting('notify.reminder.hours')) || 2))
  const windowEnd = new Date(now.getTime() + hours * 3_600_000)
  const candidates = await prisma.booking.findMany({
    where: {
      status: 'confirmed',
      userId: { not: null }, // walk-ins have nobody to remind
      items: { some: { active: true, startsAt: { gt: now, lte: windowEnd } } },
      notifications: { none: { event: 'booking.reminder' } },
    },
    include: { items: { where: { active: true }, select: { startsAt: true } } },
  })
  let queued = 0
  for (const b of candidates) {
    const first = Math.min(...b.items.map((i) => i.startsAt.getTime()))
    if (first <= now.getTime() || first > windowEnd.getTime()) continue // an earlier hour already started
    // Booked inside the reminder window (e.g. 30 min before): they don't need a reminder.
    if (!b.paidAt || b.paidAt.getTime() > first - hours * 3_600_000) continue
    await queueBookingNotification(b.id, 'booking.reminder')
    queued++
  }
  return queued
}

// ------------------------------------------------------------------ send

/** Worker: send what is due. Failed sends are retried 5 times (1, 2, 4, 8, 16 min). */
export async function processNotifications(now = new Date()) {
  const due = await prisma.notification.findMany({ where: { status: 'pending', sendAfter: { lte: now } }, orderBy: { createdAt: 'asc' }, take: 25 })
  for (const n of due) {
    try {
      const skipped = await deliver(n)
      await prisma.notification.update({ where: { id: n.id }, data: skipped ? { status: 'skipped', error: skipped } : { status: 'sent', sentAt: new Date(), error: null } })
    } catch (err) {
      const attempts = n.attempts + 1
      const retry = !(err instanceof SendError) || err.retry
      const final = !retry || attempts >= 5
      const message = err instanceof Error ? err.message : String(err)
      console.error(`notify: ${n.event}/${n.channel} for ${n.bookingId} failed (attempt ${attempts}): ${message}`)
      await prisma.notification.update({
        where: { id: n.id },
        data: { attempts, error: message.slice(0, 500), status: final ? 'failed' : 'pending', sendAfter: new Date(Date.now() + 2 ** (attempts - 1) * 60_000) },
      })
    }
  }
  return due.length
}

/** Send one message. Returns a reason when there is nothing to send. */
async function deliver(n: Notification): Promise<string | null> {
  const b = n.bookingId ? await loadBooking(n.bookingId) : null
  if (!b) return 'booking no longer exists'
  const event = n.event as NotifyEvent
  const needs = NEEDS_STATUS[event]
  if (needs && b.status !== needs) return `booking is ${b.status}`
  if (event === 'booking.refunded' && !b.refunds.length) return 'no refund'
  const locale: Locale = isLocale(b.user.locale) ? b.user.locale : DEFAULT_LOCALE

  if (n.channel === 'line') {
    const to = lineIdOf(b.user)
    if (!to) return 'customer has no LINE login'
    if (!(await getSetting('line.messagingToken'))) return 'LINE Messaging API token is not set'
    await pushLine(to, [await bookingFlex(b, locale, event)], n.retryKey)
    return null
  }
  if (isPlaceholderEmail(b.user.email)) return 'customer has no email'
  if (!(await getSetting('resend.apiKey'))) return 'email (Resend) is not set up'
  const d = details(b, locale)
  const ok = await sendMail({
    to: b.user.email,
    ...renderMail({
      locale,
      subjectKey: SUBJECT[event] ?? 'email.confirmed.subject',
      subjectVars: { code: b.code },
      paragraphs: [{ key: 'email.hello', vars: { name: b.user.name } }, { key: TITLE[event][1], vars: d.vars }, ...d.notes.map((key) => ({ key, vars: d.vars }))],
      lines: [`${d.t('booking.code')}: ${b.code}`, ...d.items, ...d.summary(event).map(([k, v]) => `${k}: ${v}`)],
      button: event === 'booking.ticket' ? { key: 'msg.viewTickets', url: `${env.PUBLIC_WEB_URL}/tickets` } : { key: 'msg.viewBooking', url: `${env.PUBLIC_WEB_URL}/bookings/${b.id}` },
    }),
  })
  if (!ok) throw new SendError('Resend did not accept the email', true)
  return null
}

// ------------------------------------------------------------------ content

const TAGS: Record<Locale, string> = { th: 'th-TH', en: 'en-GB', zh: 'zh-CN' }

function details(b: FullBooking, locale: Locale) {
  const t = (k: TextKey, v?: Record<string, string>) => serverText(locale, k, v)
  const baht = (n: number) => t('common.baht', { amount: n.toLocaleString(TAGS[locale]) })
  const dateFmt = new Intl.DateTimeFormat(TAGS[locale], { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  // A cancelled booking (or one made a ticket) has given its courts back: still name what it was for.
  const shown = b.status === 'cancelled' || b.status === 'ticket' ? b.items : b.items.filter((i) => i.active)
  const refunded = b.refunds.reduce((n, r) => n + r.amount, 0)
  const viaStripe = b.refunds.some((r) => r.provider === 'stripe' && r.status === 'pending')
  const byHand = b.refunds.find((r) => r.provider === 'manual')
  const tk = b.createdTicket
  const vars = { reason: b.cancelNote || '—', amount: baht(refunded), code: b.code, ticket: tk?.code ?? '', hours: String(tk?.hours ?? 0), value: baht(tk?.value ?? 0), method: byHand ? t(byHand.method === 'cash' ? 'pay.method.cash' : 'pay.method.transfer') : '' }
  const notes: TextKey[] = []
  if (refunded > 0 && b.status === 'cancelled') notes.push('msg.cancelled.refund')
  if (viaStripe) notes.push('msg.refund.stripeHint')
  if (byHand) notes.push('msg.refund.byHand')
  const unpaid = b.status === 'confirmed' && !b.paidAt && b.amountDue > 0
  if (unpaid) notes.push('msg.payAtCounter')
  const items = [...shown]
    .sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime() || x.courtId - y.courtId)
    .map((i) => {
      const s = fromInstant(i.startsAt)
      const e = fromInstant(i.endsAt)
      const [y, m, d] = s.ymd.split('-').map(Number) as [number, number, number]
      const court = (i.court.name as Localized)[locale] || (i.court.name as Localized).th
      return `${dateFmt.format(new Date(Date.UTC(y, m - 1, d)))} · ${fmtMinute(s.minute)}–${fmtMinute(e.minute === 0 ? 1440 : e.minute)} · ${court}`
    })
  const total = baht(b.totalAmount)
  const receipt = b.receiptNo == null ? null : formatReceiptNo(b.receiptNo)
  /** Label/value rows under the courts and times. */
  const summary = (event: NotifyEvent): [string, string][] =>
    event === 'booking.ticket' && tk
      ? [
          [t('msg.ticket.code'), tk.code],
          [t('msg.ticket.worth'), t('msg.ticket.hoursValue', { hours: vars.hours, value: vars.value })],
          ...(tk.expiresAt ? [[t('msg.ticket.validUntil'), dateFmt.format(new Date(tk.expiresAt.getTime() + 7 * 3_600_000))] as [string, string]] : []),
        ]
      : event === 'booking.cancelled' || event === 'booking.refunded'
      ? refunded > 0 ? [[t('msg.refund.amount'), vars.amount]] : []
      : unpaid
        ? [[t('booking.toPayAtCounter'), baht(b.amountDue)]]
        : [[t('booking.paid'), total], ...(receipt ? [[t('receipt.no'), receipt] as [string, string]] : [])]
  return { t, items, total, receipt, vars, notes, summary }
}

async function bookingFlex(b: FullBooking, locale: Locale, event: NotifyEvent) {
  const d = details(b, locale)
  const liffId = await getSetting('line.liffId')
  const path = event === 'booking.ticket' ? '/tickets' : `/bookings/${b.id}`
  const url = liffId ? `https://liff.line.me/${liffId}${path}` : `${env.PUBLIC_WEB_URL}${path}`
  const title = d.t(TITLE[event][0])
  const body = [d.t(TITLE[event][1], d.vars), ...d.notes.map((k) => d.t(k, d.vars))].join('\n')
  const txt = (s: string, extra: Record<string, unknown> = {}) => ({ type: 'text', text: s, wrap: true, size: 'sm', color: '#1f2937', ...extra })
  return {
    type: 'flex',
    altText: `${title} · ${b.code} · ${d.items[0] ?? ''}`,
    contents: {
      type: 'bubble',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#071e64',
        paddingAll: '16px',
        contents: [txt('PN Pickleball Club', { color: '#70ea58', weight: 'bold', size: 'xs' }), txt(title, { color: '#ffffff', weight: 'bold', size: 'lg' })],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'md',
        contents: [
          txt(d.t('booking.code'), { color: '#4b5563', size: 'xs' }),
          txt(b.code, { size: 'xxl', weight: 'bold', color: '#071e64' }),
          { type: 'separator' },
          ...d.items.map((s) => txt(s)),
          { type: 'separator' },
          ...d.summary(event).map(([k, v]) => ({
            type: 'box',
            layout: 'horizontal',
            contents: [txt(k, { color: '#4b5563' }), txt(v, { align: 'end', weight: 'bold' })],
          })),
          txt(body, { size: 'xs', color: '#4b5563' }),
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        contents: [{ type: 'button', style: 'primary', color: '#1255bd', action: { type: 'uri', label: d.t(event === 'booking.ticket' ? 'msg.viewTickets' : 'msg.viewBooking').slice(0, 40), uri: url } }],
      },
    },
  }
}

// ------------------------------------------------------------------ staff alerts

/** A payment arrived after the hold ran out and the courts were taken: staff must sort it out. */
export async function notifyStaffOrphanedPayment(bookingId: string) {
  const b = await loadBooking(bookingId)
  if (!b) return
  const staff = await prisma.user.findMany({ where: { status: 'active', role: { in: ['admin', 'office'] } } })
  for (const s of staff) {
    if (!STAFF_ROLES.has(s.role as Role) || isPlaceholderEmail(s.email)) continue
    await sendMail({
      to: s.email,
      ...renderMail({
        locale: s.locale,
        subjectKey: 'email.orphan.subject',
        paragraphs: [
          { key: 'email.orphan.body', vars: { code: b.code, name: b.user.name, member: formatShortId(b.user.shortId), phone: b.user.phone ?? '—', amount: String(b.amountDue) } },
        ],
        button: { key: 'email.orphan.button', url: `${env.PUBLIC_WEB_URL}/admin/users/${b.userId}` },
      }),
    })
  }
}
