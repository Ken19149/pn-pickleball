/**
 * Roles and permissions — see docs/SPEC.md §5.
 * The API enforces these; the web app uses them only to hide buttons.
 */
export const ROLES = ['customer', 'operator', 'office', 'admin'] as const
export type Role = (typeof ROLES)[number]

export const PERMISSIONS = [
  'booking.own', // book / pay / cancel own bookings
  'schedule.view', // all courts, day/week view (+ names/phones of bookings shown)
  'booking.checkin', // check-in, no-show
  'booking.walkin', // walk-in booking, mark paid cash
  'court.block.today', // block a court today
  'customer.view', // browse/search all customers + history
  'customer.edit', // edit customers, book on behalf
  'booking.manage', // cancel any booking, refunds
  'schedule.manage', // hours, templates, blocks on any date
  'pricing.manage', // prices, promotions
  'content.manage', // pages, UI texts / translations
  'audit.view',
  'staff.manage', // staff accounts & roles
  'user.2fa.reset',
  'integrations.manage', // API keys
  'backup.manage', // download / restore
  'user.deactivate',
  'user.delete', // delete a customer account without paid bookings
  'reports.view', // dashboard: occupancy, money taken, no-show risk
  'system.view', // system status: services, jobs, messages, versions
] as const
export type Permission = (typeof PERMISSIONS)[number]

const OPERATOR: Permission[] = [
  'booking.own',
  'schedule.view',
  'booking.checkin',
  'booking.walkin',
  'court.block.today',
]
const OFFICE: Permission[] = [
  ...OPERATOR,
  'customer.view',
  'customer.edit',
  'booking.manage',
  'schedule.manage',
  'pricing.manage',
  'content.manage',
  'audit.view',
  'reports.view',
  'system.view',
]
const ADMIN: Permission[] = [...PERMISSIONS]

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  customer: new Set(['booking.own']),
  operator: new Set(OPERATOR),
  office: new Set(OFFICE),
  admin: new Set(ADMIN),
}

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission)
}

/** Roles that must enrol in 2FA before using staff pages (operator is configurable). */
export const ROLES_REQUIRING_2FA: ReadonlySet<Role> = new Set(['office', 'admin'])
export const STAFF_ROLES: ReadonlySet<Role> = new Set(['operator', 'office', 'admin'])
