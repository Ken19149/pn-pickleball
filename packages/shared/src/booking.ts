import type { Ymd } from './time.ts'

export const SLOT_MINUTES = 60

export type Localized = { th: string; en?: string; zh?: string }

/** Booking rules editable in Admin → Schedule (SPEC §6). */
export type BookingRules = {
  /** Customers can book from today up to this many days ahead. */
  daysAhead: number
  /** Unpaid selections are released after this many minutes. */
  holdMinutes: number
  /** 0 = no limit */
  maxHoursPerBooking: number
  /** Customers can change date/time until this many hours before the start. */
  changeHoursBefore: number
}
export const DEFAULT_BOOKING_RULES: BookingRules = {
  daysAhead: 15,
  holdMinutes: 10,
  maxHoursPerBooking: 0,
  changeHoursBefore: 24,
}

export type CourtDto = { id: number; name: Localized; sortOrder: number; active: boolean }

export type PriceBandDto = { id?: number; weekdays: number[]; startMinute: number; endMinute: number; price: number; sortOrder?: number }

export const PROMOTION_TYPES = ['amount', 'fixed', 'percent'] as const
export type PromotionType = (typeof PROMOTION_TYPES)[number]
export type PromotionDto = {
  id: number
  name: Localized
  description: Localized | null
  startDate: Ymd
  endDate: Ymd
  weekdays: number[]
  startMinute: number | null
  endMinute: number | null
  courtIds: number[]
  type: PromotionType
  value: number
  active: boolean
}

export type CellState = 'free' | 'booked' | 'blocked' | 'past' | 'closed' | 'noprice'
export type Cell = { courtId: number; state: CellState; price: number | null; basePrice: number | null; promotionId: number | null }
export type DayAvailability = {
  date: Ymd
  open: boolean
  openMinute: number | null
  closeMinute: number | null
  bookable: boolean
  courts: CourtDto[]
  slots: { minute: number; cells: Cell[] }[]
}

export type BookingInfo = {
  rules: BookingRules
  today: Ymd
  lastDate: Ymd
  courts: CourtDto[]
  bands: PriceBandDto[]
  promotions: PromotionDto[]
}

/** One selected hour on the grid. */
export type SlotSelection = { courtId: number; date: Ymd; minute: number }

export type BookingStatus = 'held' | 'confirmed' | 'cancelled' | 'expired' | 'completed' | 'no_show'
export type BookingItemDto = {
  id: string
  courtId: number
  courtName: Localized
  date: Ymd
  startMinute: number
  endMinute: number
  price: number
  basePrice: number
}
export type BookingDto = {
  id: string
  code: string
  status: BookingStatus
  source: string
  totalAmount: number
  baseAmount: number
  holdExpiresAt: string | null
  paidAt: string | null
  paymentMethod: string | null
  createdAt: string
  cancelReason: string | null
  items: BookingItemDto[]
  /** First start time (UTC ISO) for sorting / countdowns */
  startsAt: string
  canChangeUntil: string
  /** "R-000123" once paid */
  receiptNo: string | null
  /** Open PromptPay QR while the booking is held */
  payment: PendingPayment | null
}

export type PendingPayment = {
  /** Text to draw as the QR code */
  qrData: string
  amount: number
  /** stripe | fake (fake = test stand-in, can be "paid" with a button) */
  provider: string
  /** Stripe test mode: scanning opens Stripe's test page instead of a bank */
  testMode: boolean
}

export const formatReceiptNo = (n: number) => `R-${String(n).padStart(6, '0')}`

/** Price one hour. Returns null when no price band covers it (hour is not bookable). */
export function priceHour(
  args: { date: Ymd; weekday: number; minute: number; courtId: number },
  bands: PriceBandDto[],
  promotions: PromotionDto[],
): { basePrice: number; price: number; promotionId: number | null } | null {
  const { date, weekday, minute, courtId } = args
  // Weekday-specific bands win over "every day" bands.
  const band = [...bands]
    .sort((a, b) => (b.weekdays.length ? 1 : 0) - (a.weekdays.length ? 1 : 0) || (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .find((b) => (!b.weekdays.length || b.weekdays.includes(weekday)) && b.startMinute <= minute && minute < b.endMinute)
  if (!band) return null
  let best = { basePrice: band.price, price: band.price, promotionId: null as number | null }
  for (const p of promotions) {
    if (!p.active || date < p.startDate || date > p.endDate) continue
    if (p.weekdays.length && !p.weekdays.includes(weekday)) continue
    if (p.startMinute != null && minute < p.startMinute) continue
    if (p.endMinute != null && minute >= p.endMinute) continue
    if (p.courtIds.length && !p.courtIds.includes(courtId)) continue
    const price = Math.max(
      0,
      Math.round(p.type === 'fixed' ? p.value : p.type === 'amount' ? band.price - p.value : band.price * (1 - p.value / 100)),
    )
    if (price < best.price) best = { basePrice: band.price, price, promotionId: p.id }
  }
  return best
}

export const localized = (v: Localized | null | undefined, locale: string) =>
  v ? ((v as Record<string, string | undefined>)[locale] || v.th || v.en || '') : ''
