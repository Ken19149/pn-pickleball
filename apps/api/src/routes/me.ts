import { Hono } from 'hono'
import { z } from 'zod'
import { LOCALES, STAFF_ROLES, formatShortId, type LoginEventDto, type Role } from '@pnpb/shared'
import { prisma } from '../db.ts'
import { audit } from '../lib/audit.ts'
import { ApiError, readBody } from '../lib/errors.ts'
import { requestInfo } from '../lib/request-info.ts'
import { toMe } from '../lib/serialize.ts'
import {
  confirmSetup,
  regenerateRecoveryCodes,
  removeTwoFactor,
  startSetup,
  twoFactorRequired,
  verifyCode,
} from '../lib/two-factor.ts'
import { currentUser, requireStepUp, requireUser, type AppEnv } from '../middleware.ts'

const phone = z
  .string()
  .trim()
  .transform((s) => s.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^\+?\d{9,15}$/))

export const meRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get('/', async (c) => c.json(await toMe(currentUser(c), c.get('session')!)))

  .patch('/', async (c) => {
    const user = currentUser(c)
    const body = await readBody(
      c,
      z.object({
        name: z.string().trim().min(1).max(80).optional(),
        phone: phone.nullable().optional(),
        locale: z.enum(LOCALES).optional(),
      }),
    )
    const updated = await prisma.user.update({ where: { id: user.id }, data: body })
    return c.json(await toMe(updated, c.get('session')!))
  })

  .get('/logins', async (c) => {
    const user = currentUser(c)
    const rows = await prisma.loginEvent.findMany({ where: { userId: user.id }, orderBy: { at: 'desc' }, take: 30 })
    return c.json(rows.map((r): LoginEventDto => ({ ...r, at: r.at.toISOString() })))
  })

  .post('/request-deletion', async (c) => {
    const user = currentUser(c)
    await audit({ actorId: user.id, action: 'user.deletion.request', entity: 'user', entityId: user.id, ip: requestInfo(c.req.raw.headers).ip })
    return c.json({ ok: true })
  })

  // ---------------------------------------------------------------- staff 2FA
  .post('/2fa/setup', async (c) => {
    const user = currentUser(c)
    if (!STAFF_ROLES.has(user.role as Role)) throw new ApiError(403, 'FORBIDDEN')
    const tf = await prisma.twoFactor.findUnique({ where: { userId: user.id } })
    if (tf?.enabledAt) throw new ApiError(409, 'VALIDATION', '2FA already enabled')
    return c.json(await startSetup(user.id, `${user.name} (${formatShortId(user.shortId)})`))
  })

  .post('/2fa/enable', async (c) => {
    const user = currentUser(c)
    const { code } = await readBody(c, z.object({ code: z.string().min(6).max(20) }))
    const recoveryCodes = await confirmSetup(user.id, code)
    await prisma.session.update({ where: { id: c.get('session')!.id }, data: { twoFactorVerifiedAt: new Date() } })
    await audit({ actorId: user.id, action: 'user.2fa.enable', entity: 'user', entityId: user.id, ip: requestInfo(c.req.raw.headers).ip })
    return c.json({ recoveryCodes })
  })

  .post('/2fa/verify', async (c) => {
    const user = currentUser(c)
    const { code } = await readBody(c, z.object({ code: z.string().min(6).max(20) }))
    const info = requestInfo(c.req.raw.headers)
    try {
      const kind = await verifyCode(user.id, code)
      await prisma.session.update({ where: { id: c.get('session')!.id }, data: { twoFactorVerifiedAt: new Date() } })
      await prisma.loginEvent.create({ data: { userId: user.id, method: kind === 'recovery' ? '2fa-recovery-code' : '2fa', ...info } })
      const left = (await prisma.twoFactor.findUnique({ where: { userId: user.id } }))?.recoveryCodes.length ?? 0
      return c.json({ ok: true, recoveryCodesLeft: left })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_CODE') {
        await prisma.loginEvent.create({ data: { userId: user.id, method: '2fa', success: false, ...info } })
      }
      throw err
    }
  })

  .post('/2fa/recovery-codes', requireStepUp, async (c) => {
    const user = currentUser(c)
    const recoveryCodes = await regenerateRecoveryCodes(user.id)
    await audit({ actorId: user.id, action: 'user.2fa.recoveryCodes', entity: 'user', entityId: user.id })
    return c.json({ recoveryCodes })
  })

  .post('/2fa/disable', requireStepUp, async (c) => {
    const user = currentUser(c)
    if (await twoFactorRequired(user.role as Role)) throw new ApiError(403, 'FORBIDDEN', '2FA is required for your role')
    await removeTwoFactor(user.id)
    await audit({ actorId: user.id, action: 'user.2fa.disable', entity: 'user', entityId: user.id })
    return c.json({ ok: true })
  })
