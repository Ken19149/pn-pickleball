import { Hono } from 'hono'
import { z } from 'zod'
import {
  INTEGRATION_SETTINGS,
  ROLES,
  formatShortId,
  isPlaceholderEmail,
  parseShortId,
  type AdminUserRow,
  type AuditRow,
  type LoginEventDto,
} from '@pnpb/shared'
import type { Prisma, User } from '../generated/prisma/client.ts'
import { prisma } from '../db.ts'
import { audit } from '../lib/audit.ts'
import { ApiError, readBody } from '../lib/errors.ts'
import { lineBotStatus } from '../lib/line.ts'
import { stripeFor } from '../lib/payments.ts'
import { requestInfo } from '../lib/request-info.ts'
import { getSetting, integrationStatus, setSetting } from '../lib/settings.ts'
import { testOffsite } from '../backup.ts'
import { removeTwoFactor } from '../lib/two-factor.ts'
import { currentUser, requirePermission, requireStepUp, requireUser, type AppEnv } from '../middleware.ts'

async function toRow(u: User & { accounts?: { providerId: string }[]; twoFactor?: { enabledAt: Date | null } | null }): Promise<AdminUserRow> {
  return {
    id: u.id,
    shortId: formatShortId(u.shortId),
    name: u.name,
    email: isPlaceholderEmail(u.email) ? null : u.email,
    phone: u.phone,
    role: u.role as AdminUserRow['role'],
    status: u.status,
    isOwner: u.isOwner,
    twoFactorEnabled: !!u.twoFactor?.enabledAt,
    providers: [...new Set((u.accounts ?? []).map((a) => a.providerId))],
    createdAt: u.createdAt.toISOString(),
  }
}

const include = { accounts: { select: { providerId: true } }, twoFactor: { select: { enabledAt: true } } } as const

async function findTarget(id: string) {
  const user = await prisma.user.findUnique({ where: { id }, include })
  if (!user) throw new ApiError(404, 'NOT_FOUND')
  return user
}

/** Owner protection + no self-changes for role/2FA/deactivation. */
function guardTarget(actor: User, target: User) {
  if (actor.id === target.id) throw new ApiError(403, 'NOT_SELF')
  if (target.isOwner && !actor.isOwner) throw new ApiError(403, 'OWNER_PROTECTED')
}

async function guardLastAdmin(target: User) {
  if (target.role !== 'admin' || target.status !== 'active') return
  const admins = await prisma.user.count({ where: { role: 'admin', status: 'active' } })
  if (admins <= 1) throw new ApiError(409, 'LAST_ADMIN')
}

export const adminRoutes = new Hono<AppEnv>()
  .use(requireUser)

  // ---------------------------------------------------------------- users
  .get('/users', requirePermission('customer.view'), async (c) => {
    const q = (c.req.query('q') ?? '').trim()
    const role = c.req.query('role')
    const page = Math.max(1, Number(c.req.query('page') ?? 1))
    const shortId = q ? parseShortId(q) : null
    const where: Prisma.UserWhereInput = {
      ...(role && (ROLES as readonly string[]).includes(role) ? { role } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { email: { contains: q, mode: 'insensitive' } },
              { phone: { contains: q.replace(/[\s-]/g, '') } },
              ...(shortId ? [{ shortId }] : []),
            ],
          }
        : {}),
    }
    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({ where, include, orderBy: { createdAt: 'desc' }, take: 50, skip: (page - 1) * 50 }),
    ])
    return c.json({ total, page, pageSize: 50, users: await Promise.all(users.map(toRow)) })
  })

  .get('/users/:id', requirePermission('customer.view'), async (c) => {
    const user = await findTarget(c.req.param('id'))
    const logins = await prisma.loginEvent.findMany({ where: { userId: user.id }, orderBy: { at: 'desc' }, take: 50 })
    return c.json({
      user: await toRow(user),
      logins: logins.map((r): LoginEventDto => ({ ...r, at: r.at.toISOString() })),
    })
  })

  .patch('/users/:id', requirePermission('customer.edit'), async (c) => {
    const actor = currentUser(c)
    const target = await findTarget(c.req.param('id'))
    if (target.isOwner && !actor.isOwner && target.id !== actor.id) throw new ApiError(403, 'OWNER_PROTECTED')
    const body = await readBody(
      c,
      z.object({
        name: z.string().trim().min(1).max(80).optional(),
        phone: z.string().trim().max(20).nullable().optional(),
      }),
    )
    const updated = await prisma.user.update({ where: { id: target.id }, data: body, include })
    await audit({
      actorId: actor.id,
      action: 'user.update',
      entity: 'user',
      entityId: target.id,
      before: { name: target.name, phone: target.phone },
      after: body,
      ip: requestInfo(c.req.raw.headers).ip,
    })
    return c.json(await toRow(updated))
  })

  .put('/users/:id/role', requirePermission('staff.manage'), requireStepUp, async (c) => {
    const actor = currentUser(c)
    const target = await findTarget(c.req.param('id'))
    guardTarget(actor, target)
    const { role } = await readBody(c, z.object({ role: z.enum(ROLES) }))
    if (role !== 'admin') await guardLastAdmin(target)
    const updated = await prisma.user.update({ where: { id: target.id }, data: { role }, include })
    await audit({ actorId: actor.id, action: 'user.role.change', entity: 'user', entityId: target.id, before: { role: target.role }, after: { role }, ip: requestInfo(c.req.raw.headers).ip })
    return c.json(await toRow(updated))
  })

  .post('/users/:id/2fa/reset', requirePermission('user.2fa.reset'), requireStepUp, async (c) => {
    const actor = currentUser(c)
    const target = await findTarget(c.req.param('id'))
    guardTarget(actor, target)
    await removeTwoFactor(target.id)
    await audit({ actorId: actor.id, action: 'user.2fa.reset', entity: 'user', entityId: target.id, ip: requestInfo(c.req.raw.headers).ip })
    return c.json(await toRow(await findTarget(target.id)))
  })

  .post('/users/:id/status', requirePermission('user.deactivate'), requireStepUp, async (c) => {
    const actor = currentUser(c)
    const target = await findTarget(c.req.param('id'))
    guardTarget(actor, target)
    const { status } = await readBody(c, z.object({ status: z.enum(['active', 'deactivated']) }))
    if (status === 'deactivated') await guardLastAdmin(target)
    const updated = await prisma.user.update({ where: { id: target.id }, data: { status }, include })
    if (status === 'deactivated') await prisma.session.deleteMany({ where: { userId: target.id } })
    await audit({ actorId: actor.id, action: 'user.status.change', entity: 'user', entityId: target.id, before: { status: target.status }, after: { status }, ip: requestInfo(c.req.raw.headers).ip })
    return c.json(await toRow(updated))
  })

  // Removes a customer and everything that is theirs (logins, sessions, unpaid holds).
  // Paid bookings are business records, so those accounts can only be deactivated.
  .delete('/users/:id', requirePermission('user.delete'), requireStepUp, async (c) => {
    const actor = currentUser(c)
    const target = await findTarget(c.req.param('id'))
    guardTarget(actor, target)
    if (target.role !== 'customer' || target.isOwner) throw new ApiError(409, 'NOT_CUSTOMER')
    await prisma.$transaction(async (tx) => {
      if ((await tx.booking.count({ where: { userId: target.id, paidAt: { not: null } } })) || (await tx.ticket.count({ where: { ownerId: target.id } }))) throw new ApiError(409, 'HAS_PAID_BOOKINGS')
      await tx.booking.deleteMany({ where: { userId: target.id } })
      await tx.user.delete({ where: { id: target.id } })
    })
    await audit({
      actorId: actor.id,
      action: 'user.delete',
      entity: 'user',
      entityId: target.id,
      before: { shortId: target.shortId, name: target.name, email: target.email, phone: target.phone, providers: target.accounts.map((a) => a.providerId) },
      ip: requestInfo(c.req.raw.headers).ip,
    })
    return c.json({ ok: true })
  })

  // ---------------------------------------------------------------- audit log
  .get('/audit', requirePermission('audit.view'), async (c) => {
    const page = Math.max(1, Number(c.req.query('page') ?? 1))
    const entityId = c.req.query('entityId')
    const where: Prisma.AuditLogWhereInput = entityId ? { entityId } : {}
    const [total, rows] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        orderBy: { at: 'desc' },
        take: 50,
        skip: (page - 1) * 50,
        include: { actor: { select: { id: true, name: true, shortId: true } } },
      }),
    ])
    return c.json({
      total,
      page,
      pageSize: 50,
      rows: rows.map(
        (r): AuditRow => ({
          ...r,
          at: r.at.toISOString(),
          actor: r.actor ? { ...r.actor, shortId: formatShortId(r.actor.shortId) } : null,
        }),
      ),
    })
  })

  // ---------------------------------------------------------------- integrations
  .get('/integrations', requirePermission('integrations.manage'), async (c) => c.json(await integrationStatus()))

  .put('/integrations', requirePermission('integrations.manage'), requireStepUp, async (c) => {
    const actor = currentUser(c)
    const keys = INTEGRATION_SETTINGS.map((d) => d.key) as [string, ...string[]]
    const { key, value } = await readBody(c, z.object({ key: z.enum(keys), value: z.string().trim().max(2000).nullable() }))
    const def = INTEGRATION_SETTINGS.find((d) => d.key === key)!
    const before = def.secret ? undefined : await getSetting(key)
    await setSetting(key, value || null, actor.id)
    await audit({
      actorId: actor.id,
      action: 'settings.update',
      entity: 'setting',
      entityId: key,
      // Never log secret values.
      before: def.secret ? { set: '***' } : { value: before },
      after: def.secret ? { set: value ? '***' : null } : { value },
      ip: requestInfo(c.req.raw.headers).ip,
    })
    return c.json(await integrationStatus())
  })

  .post('/integrations/test', requirePermission('integrations.manage'), async (c) => {
    const { service } = await readBody(c, z.object({ service: z.enum(['line', 'linebot', 'email', 'stripe', 'r2']) }))
    if (service === 'linebot') return c.json(await lineBotStatus())
    if (service === 'stripe') return c.json(await stripeStatus())
    if (service === 'r2') return c.json(await testOffsite())
    if (service === 'email') {
      const key = await getSetting('resend.apiKey')
      if (!key) return c.json({ ok: false, message: 'Resend API key is not set' })
      const res = await fetch('https://api.resend.com/domains', { headers: { authorization: `Bearer ${key}` } })
      if (res.status === 401 || res.status === 403) {
        // Sending-only keys cannot list domains but are valid for sending.
        const body = await res.text()
        if (/restricted|only send/i.test(body)) return c.json({ ok: true, message: 'Key is valid (sending only)' })
        return c.json({ ok: false, message: `Resend rejected the key (${res.status})` })
      }
      if (!res.ok) return c.json({ ok: false, message: `Resend error ${res.status}` })
      const data = (await res.json()) as { data?: { name: string; status: string }[] }
      const domains = (data.data ?? []).map((d) => `${d.name} (${d.status})`).join(', ')
      return c.json({ ok: true, message: domains ? `Domains: ${domains}` : 'Key valid, but no domains added yet' })
    }
    const [id, secret] = await Promise.all([getSetting('line.channelId'), getSetting('line.channelSecret')])
    if (!id || !secret) return c.json({ ok: false, message: 'Channel ID and channel secret are required' })
    const liffChannel = (await getSetting('line.liffId'))?.trim().split('-')[0]
    if (liffChannel && liffChannel !== id.trim())
      return c.json({ ok: false, message: `The LIFF ID belongs to channel ${liffChannel}, but the Channel ID is ${id}. Use the Channel ID and secret of the LINE Login channel.` })
    const res = await fetch('https://api.line.me/v2/oauth/accessToken', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }),
    })
    if (res.ok) return c.json({ ok: true, message: 'LINE accepted the channel ID and secret' })
    return c.json({ ok: false, message: `LINE rejected the credentials (${res.status}): ${await res.text()}` })
  })

/** Stripe "Test connection": mode, account name and whether PromptPay is switched on. */
async function stripeStatus(): Promise<{ ok: boolean; message: string }> {
  const [key, webhook] = await Promise.all([getSetting('stripe.secretKey'), getSetting('stripe.webhookSecret')])
  if (!key) return { ok: false, message: 'Stripe secret key is not set' }
  const mode = /^(sk|rk)_test_/.test(key) ? 'TEST mode' : 'LIVE mode'
  try {
    const stripe = stripeFor(key)
    // A restricted key (rk_…) may not be allowed to read the account; payments work without it.
    const acct = await stripe.accounts.retrieveCurrent().catch((err: { statusCode?: number }) => {
      if (err.statusCode === 403) return null
      throw err
    })
    // A normal (non-Connect) account has no capabilities list: what counts is the
    // default payment method configuration (Stripe → Settings → Payment methods).
    const configs = await stripe.paymentMethodConfigurations.list({ limit: 20 })
    const pp = (configs.data.find((c) => c.is_default) ?? configs.data[0])?.promptpay
    const promptpay = pp
      ? !pp.available ? 'not available' : pp.display_preference.value === 'on' ? 'active' : 'turned off'
      : (acct?.capabilities?.promptpay_payments ?? 'not available')
    const name = acct ? `${acct.settings?.dashboard?.display_name || acct.business_profile?.name || acct.id} · ${acct.country}` : 'restricted key'
    const problems = [
      acct && acct.country !== 'TH' && 'PromptPay needs a Stripe account in Thailand',
      promptpay !== 'active' && `PromptPay is ${promptpay} (Stripe → Settings → Payment methods)`,
      !webhook && 'webhook signing secret is not set',
    ].filter(Boolean)
    return { ok: !problems.length, message: `${mode} · ${name} · PromptPay: ${promptpay}${problems.length ? ` — ${problems.join('; ')}` : ''}` }
  } catch (err) {
    return { ok: false, message: `${mode} · Stripe rejected the key: ${err instanceof Error ? err.message : err}` }
  }
}
