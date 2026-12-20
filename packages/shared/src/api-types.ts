import type { Permission, Role } from './roles.ts'

/** Shapes returned by the API, shared with the web app. */

export type Me = {
  id: string
  shortId: string
  name: string
  email: string | null
  emailVerified: boolean
  phone: string | null
  locale: string
  image: string | null
  role: Role
  isOwner: boolean
  providers: string[]
  permissions: Permission[]
  isStaff: boolean
  twoFactor: { enabled: boolean; required: boolean; verified: boolean }
}

export type LoginEventDto = {
  id: string
  at: string
  method: string
  success: boolean
  ip: string | null
  userAgent: string | null
  country: string | null
  city: string | null
}

export type PublicConfig = {
  env: string
  version: string
  line: { enabled: boolean; liffId: string | null }
  email: { enabled: boolean }
  /** PromptPay can be paid (Stripe keys set, or a test stand-in outside production) */
  payments: boolean
}

export type AdminUserRow = {
  id: string
  shortId: string
  name: string
  email: string | null
  phone: string | null
  role: Role
  status: string
  isOwner: boolean
  twoFactorEnabled: boolean
  providers: string[]
  createdAt: string
}

export type AuditRow = {
  id: string
  at: string
  actor: { id: string; name: string; shortId: string } | null
  action: string
  entity: string | null
  entityId: string | null
  before: unknown
  after: unknown
  ip: string | null
}

/** Error codes the web app reacts to. */
export const API_ERRORS = {
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  TWO_FACTOR_ENROLL_REQUIRED: 'TWO_FACTOR_ENROLL_REQUIRED',
  TWO_FACTOR_REQUIRED: 'TWO_FACTOR_REQUIRED',
  REAUTH_REQUIRED: 'REAUTH_REQUIRED',
  INVALID_CODE: 'INVALID_CODE',
  TOO_MANY_ATTEMPTS: 'TOO_MANY_ATTEMPTS',
  OWNER_PROTECTED: 'OWNER_PROTECTED',
  LAST_ADMIN: 'LAST_ADMIN',
  NOT_SELF: 'NOT_SELF',
  NOT_FOUND: 'NOT_FOUND',
  VALIDATION: 'VALIDATION',
  // Booking (M3)
  SLOT_TAKEN: 'SLOT_TAKEN',
  SLOT_UNAVAILABLE: 'SLOT_UNAVAILABLE',
  DATE_NOT_BOOKABLE: 'DATE_NOT_BOOKABLE',
  TOO_MANY_HOURS: 'TOO_MANY_HOURS',
  HOLD_EXPIRED: 'HOLD_EXPIRED',
  INVALID_STATE: 'INVALID_STATE',
  NOT_IN_PROD: 'NOT_IN_PROD',
  NOT_CUSTOMER: 'NOT_CUSTOMER',
  HAS_PAID_BOOKINGS: 'HAS_PAID_BOOKINGS',
  PAYMENTS_UNAVAILABLE: 'PAYMENTS_UNAVAILABLE',
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  CHANGE_NOT_ALLOWED: 'CHANGE_NOT_ALLOWED',
  NO_CHANGE: 'NO_CHANGE',
  TICKET_NOT_ALLOWED: 'TICKET_NOT_ALLOWED',
  TICKET_UNAVAILABLE: 'TICKET_UNAVAILABLE',
  TICKET_IN_USE: 'TICKET_IN_USE',
  GIFT_INVALID: 'GIFT_INVALID',
  NOTHING_TO_PAY: 'NOTHING_TO_PAY',
  PAYMENT_REQUIRED: 'PAYMENT_REQUIRED',
  // Refunds (M6)
  REFUND_TOO_MUCH: 'REFUND_TOO_MUCH',
  REFUND_NO_EMAIL: 'REFUND_NO_EMAIL',
  REFUND_FAILED: 'REFUND_FAILED',
  // Backups (M6)
  BACKUP_BUSY: 'BACKUP_BUSY',
  BACKUP_FAILED: 'BACKUP_FAILED',
  RESTORE_FAILED: 'RESTORE_FAILED',
  CONFIRM_MISMATCH: 'CONFIRM_MISMATCH',
  MAINTENANCE: 'MAINTENANCE',
} as const
export type ApiErrorCode = keyof typeof API_ERRORS
