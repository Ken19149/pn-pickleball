import { PERMISSIONS, STAFF_ROLES, can, formatShortId, isPlaceholderEmail, type Me, type Role } from '@pnpb/shared'
import type { Session, User } from '../generated/prisma/client.ts'
import { prisma } from '../db.ts'
import { STAFF_UNLOCK_HOURS, twoFactorRequired } from './two-factor.ts'

export async function toMe(user: User, session: Session): Promise<Me> {
  const role = user.role as Role
  const [accounts, tf] = await Promise.all([
    prisma.account.findMany({ where: { userId: user.id }, select: { providerId: true } }),
    prisma.twoFactor.findUnique({ where: { userId: user.id }, select: { enabledAt: true } }),
  ])
  const v = session.twoFactorVerifiedAt
  return {
    id: user.id,
    shortId: formatShortId(user.shortId),
    name: user.name,
    email: isPlaceholderEmail(user.email) ? null : user.email,
    emailVerified: user.emailVerified,
    phone: user.phone,
    locale: user.locale,
    image: user.image,
    role,
    isOwner: user.isOwner,
    providers: [...new Set(accounts.map((a) => a.providerId))],
    permissions: PERMISSIONS.filter((p) => can(role, p)),
    isStaff: STAFF_ROLES.has(role),
    twoFactor: {
      enabled: !!tf?.enabledAt,
      required: await twoFactorRequired(role),
      verified: !!v && Date.now() - v.getTime() < STAFF_UNLOCK_HOURS * 3_600_000,
    },
  }
}
