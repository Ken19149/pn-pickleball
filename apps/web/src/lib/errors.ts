import type { TextKey } from '@pnpb/shared'
import { ApiErr } from './api.ts'

const MAP: Record<string, TextKey> = {
  BACKUP_BUSY: 'error.backupBusy',
  BACKUP_FAILED: 'error.backupFailed',
  RESTORE_FAILED: 'error.restoreFailed',
  CONFIRM_MISMATCH: 'error.confirmMismatch',
  MAINTENANCE: 'error.maintenance',
  NETWORK: 'error.network',
  UNAUTHENTICATED: 'error.unauthenticated',
  FORBIDDEN: 'error.forbidden',
  INVALID_CODE: 'error.invalidCode',
  TOO_MANY_ATTEMPTS: 'error.tooManyAttempts',
  OWNER_PROTECTED: 'error.ownerProtected',
  LAST_ADMIN: 'error.lastAdmin',
  NOT_SELF: 'error.notSelf',
  NOT_FOUND: 'error.notFound',
  VALIDATION: 'error.validation',
  SLOT_TAKEN: 'book.slotTaken',
  SLOT_UNAVAILABLE: 'book.slotUnavailable',
  HOLD_EXPIRED: 'error.holdExpired',
  INVALID_STATE: 'error.invalidState',
  NOT_CUSTOMER: 'error.notCustomer',
  HAS_PAID_BOOKINGS: 'error.hasPaidBookings',
  PAYMENTS_UNAVAILABLE: 'error.paymentsUnavailable',
  PAYMENT_FAILED: 'error.paymentFailed',
  CHANGE_NOT_ALLOWED: 'change.notAllowed',
  NO_CHANGE: 'change.same',
  TICKET_NOT_ALLOWED: 'error.ticketNotAllowed',
  TICKET_UNAVAILABLE: 'error.TICKET_UNAVAILABLE',
  TICKET_IN_USE: 'tickets.inUse',
  GIFT_INVALID: 'error.giftInvalid',
  NOTHING_TO_PAY: 'error.invalidState',
  PAYMENT_REQUIRED: 'error.invalidState',
  // Better Auth codes
  INVALID_EMAIL_OR_PASSWORD: 'auth.error.invalidCredentials',
  EMAIL_NOT_VERIFIED: 'auth.error.emailNotVerified',
  USER_ALREADY_EXISTS: 'auth.error.userExists',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'auth.error.userExists',
  PASSWORD_TOO_SHORT: 'auth.error.passwordTooShort',
  INVALID_TOKEN: 'auth.error.invalidToken',
  ACCOUNT_DEACTIVATED: 'auth.error.deactivated',
  TOO_MANY_REQUESTS: 'error.tooManyAttempts',
}

/** `?error=` codes Better Auth adds when a LINE login/connect comes back with a problem. */
export function lineErrorKey(code: string | null): TextKey | null {
  if (!code) return null
  if (code === 'account_already_linked_to_different_user') return 'auth.error.lineInUse'
  if (code === 'account_not_linked') return 'auth.error.lineEmailInUse'
  return 'auth.error.line'
}

/** Any error (our API, Better Auth, network) → translation key. */
export function errorKey(err: unknown): TextKey {
  if (err instanceof ApiErr) return MAP[err.code] ?? 'error.generic'
  const e = err as { code?: string; message?: string; status?: number } | null
  if (e?.status === 429) return 'error.tooManyAttempts'
  if (e?.message === 'ACCOUNT_DEACTIVATED') return 'auth.error.deactivated'
  return (e?.code && MAP[e.code]) || 'error.generic'
}
