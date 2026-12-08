import type { th } from './th.ts'

export const en: Partial<Record<keyof typeof th, string>> = {
  'app.name': 'PN Pickleball Club',
  'home.tagline': 'Book a pickleball court in seconds, right from LINE',
  'home.comingSoon': 'Online court booking is opening soon',
  'status.api.ok': 'System online',
  'status.api.down': 'Booking is temporarily unavailable. Please try again shortly.',
  'status.api.checking': 'Checking system…',
  'env.staging': 'STAGING — test system, bookings are not real',
}
