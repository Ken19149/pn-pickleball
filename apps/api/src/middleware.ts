import { createMiddleware } from 'hono/factory'
import { can, STAFF_ROLES, type Permission, type Role } from '@pnpb/shared'
import type { Session, User } from './generated/prisma/client.ts'
import { getAuth } from './auth.ts'
import { prisma } from './db.ts'
import { ApiError } from './lib/errors.ts'
import { STAFF_UNLOCK_HOURS, STEP_UP_MINUTES, twoFactorRequired } from './lib/two-factor.ts'

export type AppEnv = { Variables: { user: User | null; session: Session | null } }

/** Loads the signed-in user (fresh from the database: role/status changes apply at once). */
export const loadSession = createMiddleware<AppEnv>(async (c, next) => {
  c.set('user', null)
  c.set('session', null)
  const auth = await getAuth()
  const s = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null)
  if (s) {
    const [user, session] = await Promise.all([
      prisma.user.findUnique({ where: { id: s.user.id } }),
      prisma.session.findUnique({ where: { id: s.session.id } }),
    ])
    if (user?.status === 'active' && session) {
      c.set('user', user)
      c.set('session', session)
    }
  }
  await next()
})

export function currentUser(c: { get: (k: 'user') => User | null }): User {
  const user = c.get('user')
  if (!user) throw new ApiError(401, 'UNAUTHENTICATED')
  return user
}

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  currentUser(c)
  await next()
})

/** Staff pages: role must be staff, and 2FA must be enrolled (if required) and unlocked. */
export async function checkStaffGate(user: User, session: Session) {
  if (!STAFF_ROLES.has(user.role as Role)) throw new ApiError(403, 'FORBIDDEN')
  const tf = await prisma.twoFactor.findUnique({ where: { userId: user.id }, select: { enabledAt: true } })
  const enrolled = !!tf?.enabledAt
  if (!enrolled && (await twoFactorRequired(user.role as Role))) throw new ApiError(403, 'TWO_FACTOR_ENROLL_REQUIRED')
  if (enrolled) {
    const v = session.twoFactorVerifiedAt
    if (!v || Date.now() - v.getTime() > STAFF_UNLOCK_HOURS * 3_600_000) throw new ApiError(403, 'TWO_FACTOR_REQUIRED')
  }
}

export const requirePermission = (permission: Permission) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const user = currentUser(c)
    if (!can(user.role as Role, permission)) throw new ApiError(403, 'FORBIDDEN')
    if (permission !== 'booking.own') await checkStaffGate(user, c.get('session')!)
    await next()
  })

/** Dangerous actions: a 2FA code must have been entered in the last few minutes. */
export const requireStepUp = createMiddleware<AppEnv>(async (c, next) => {
  const v = c.get('session')?.twoFactorVerifiedAt
  if (!v || Date.now() - v.getTime() > STEP_UP_MINUTES * 60_000) throw new ApiError(403, 'REAUTH_REQUIRED')
  await next()
})
