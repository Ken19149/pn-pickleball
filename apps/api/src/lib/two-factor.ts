import { randomBytes } from 'node:crypto'
import * as OTPAuth from 'otpauth'
import { ROLES_REQUIRING_2FA, type Role } from '@pnpb/shared'
import { prisma } from '../db.ts'
import { decrypt, encrypt, safeEqual, sha256 } from './crypto.ts'
import { getSetting } from './settings.ts'
import { ApiError } from './errors.ts'

/** Staff sessions must re-enter a code after this long. */
export const STAFF_UNLOCK_HOURS = 12
/** Dangerous actions need a code entered within this many minutes. */
export const STEP_UP_MINUTES = 10

export async function twoFactorRequired(role: Role): Promise<boolean> {
  if (ROLES_REQUIRING_2FA.has(role)) return true
  if (role === 'operator') return (await getSetting('security.operatorRequires2fa')) === 'true'
  return false
}

function totp(secretBase32: string, label: string) {
  return new OTPAuth.TOTP({
    issuer: 'PN Pickleball Club',
    label,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  })
}

export async function startSetup(userId: string, label: string) {
  const secret = new OTPAuth.Secret({ size: 20 }).base32
  await prisma.twoFactor.upsert({
    where: { userId },
    create: { userId, pendingEnc: encrypt(secret), recoveryCodes: [] },
    update: { pendingEnc: encrypt(secret) },
  })
  return { secret, uri: totp(secret, label).toString() }
}

// Brute-force protection: 5 wrong codes per 15 minutes per user.
const failures = new Map<string, { count: number; resetAt: number }>()
// Replay protection: a TOTP code can only be used once.
const lastStep = new Map<string, number>()

function checkRate(userId: string) {
  const f = failures.get(userId)
  if (f && f.resetAt > Date.now() && f.count >= 5) throw new ApiError(429, 'TOO_MANY_ATTEMPTS')
}
function recordFailure(userId: string) {
  const f = failures.get(userId)
  if (!f || f.resetAt < Date.now()) failures.set(userId, { count: 1, resetAt: Date.now() + 15 * 60_000 })
  else f.count++
}

const normalize = (code: string) => code.replace(/[\s-]/g, '').toLowerCase()

function validateTotp(userId: string, secret: string, code: string): boolean {
  const delta = totp(secret, '').validate({ token: normalize(code), window: 1 })
  if (delta === null) return false
  const step = Math.floor(Date.now() / 30_000) + delta
  if ((lastStep.get(userId) ?? -1) >= step) return false
  lastStep.set(userId, step)
  return true
}

function newRecoveryCodes() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  return Array.from({ length: 10 }, () => {
    const bytes = randomBytes(10)
    const s = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
    return `${s.slice(0, 5)}-${s.slice(5)}`
  })
}

/** Confirms enrolment with the first code; returns one-time recovery codes. */
export async function confirmSetup(userId: string, code: string): Promise<string[]> {
  checkRate(userId)
  const row = await prisma.twoFactor.findUnique({ where: { userId } })
  if (!row?.pendingEnc) throw new ApiError(400, 'VALIDATION', 'No setup in progress')
  const secret = decrypt(row.pendingEnc)
  if (!validateTotp(userId, secret, code)) {
    recordFailure(userId)
    throw new ApiError(400, 'INVALID_CODE')
  }
  const codes = newRecoveryCodes()
  await prisma.twoFactor.update({
    where: { userId },
    data: { secretEnc: encrypt(secret), pendingEnc: null, enabledAt: new Date(), recoveryCodes: codes.map((c) => sha256(normalize(c))) },
  })
  return codes
}

/** Checks an authenticator code or a recovery code (recovery codes are single-use). */
export async function verifyCode(userId: string, code: string): Promise<'totp' | 'recovery'> {
  checkRate(userId)
  const row = await prisma.twoFactor.findUnique({ where: { userId } })
  if (!row?.secretEnc || !row.enabledAt) throw new ApiError(400, 'TWO_FACTOR_ENROLL_REQUIRED')
  const n = normalize(code)
  if (/^\d{6}$/.test(n)) {
    if (validateTotp(userId, decrypt(row.secretEnc), n)) return 'totp'
  } else {
    const hash = sha256(n)
    const idx = row.recoveryCodes.findIndex((h) => safeEqual(h, hash))
    if (idx >= 0) {
      await prisma.twoFactor.update({
        where: { userId },
        data: { recoveryCodes: row.recoveryCodes.filter((_, i) => i !== idx) },
      })
      return 'recovery'
    }
  }
  recordFailure(userId)
  throw new ApiError(400, 'INVALID_CODE')
}

export async function regenerateRecoveryCodes(userId: string) {
  const codes = newRecoveryCodes()
  await prisma.twoFactor.update({ where: { userId }, data: { recoveryCodes: codes.map((c) => sha256(normalize(c))) } })
  return codes
}

/** Removes 2FA and locks every session of the user until a new code is entered. */
export async function removeTwoFactor(userId: string) {
  await prisma.twoFactor.deleteMany({ where: { userId } })
  await prisma.session.updateMany({ where: { userId }, data: { twoFactorVerifiedAt: null } })
  lastStep.delete(userId)
}
