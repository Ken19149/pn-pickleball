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
  /** Changes allowed per booking (0 = changes off). */
  maxChanges: number
  /** Customers may turn a paid booking into a ticket ("play later"). */
  ticketsEnabled: boolean
  /** … until this many hours before the start. */
  ticketHoursBefore: number
  /** Tickets expire after this many days (0 = never). */
  ticketValidDays: number
}
export const DEFAULT_BOOKING_RULES: BookingRules = {
  daysAhead: 15,
  holdMinutes: 10,
  maxHoursPerBooking: 0,
  changeHoursBefore: 24,
  maxChanges: 2,
  ticketsEnabled: true,
  ticketHoursBefore: 24,
  ticketValidDays: 0,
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
export type Cell = {
  courtId: number
  state: CellState
  price: number | null
  basePrice: number | null
  promotionId: number | null
  /** Changing a booking: this hour belongs to the booking being changed (shown as free). */
  mine?: boolean
}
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

/** Staff day view: one court-time that is booked. */
export type Attendance = 'here' | 'no_show'
export type StaffDayBooking = {
  itemId: string
  bookingId: string
  code: string
  status: string
  source: string
  courtId: number
  startMinute: number
  endMinute: number
  /** Whole booking (may include other courts or days) */
  total: number
  paymentMethod: string | null
  receiptNo: string | null
  note: string | null
  attendance: Attendance | null
  /** name is null for a walk-in who gave none; shortId is null for every walk-in */
  customer: { name: string | null; phone: string | null; shortId: string | null }
  /** A walk-in recorded by mistake can still be undone by the person looking */
  canVoid: boolean
  /** Booked by staff for a member who pays at the counter, not paid yet */
  unpaid: boolean
}
/** Money taken at the counter on that day (walk-ins, not cancelled), less what was paid back from it. */
export type CounterTotals = { cash: number; transfer: number; count: number }
export type StaffDay = DayAvailability & { bookings: StaffDayBooking[]; counter: CounterTotals }
/** Staff week view: per day and hour, which courts are taken. */
export type WeekHour = { minute: number; booked: number[]; blocked: number[] }
export type WeekDay = {
  date: Ymd
  open: boolean
  openMinute: number | null
  closeMinute: number | null
  hours: WeekHour[]
  /** court-hours booked / court-hours the club is open (blocked ones left out) */
  bookedHours: number
  openHours: number
  /** bookings that day still to be paid at the counter */
  unpaid: number
}
export type StaffWeek = { from: Ymd; today: Ymd; courts: CourtDto[]; days: WeekDay[] }
export const WALKIN_METHODS = ['cash', 'transfer'] as const
/** Staff booking for a member: paid now (cash / transfer) or at the counter when they come */
export const STAFF_BOOKING_PAYMENTS = ['cash', 'transfer', 'later'] as const
export type StaffBookingPayment = (typeof STAFF_BOOKING_PAYMENTS)[number]
/** How far ahead staff may book for a member (customers: BookingRules.daysAhead) */
export const STAFF_BOOK_DAYS_AHEAD = 365
export type WalkinMethod = (typeof WALKIN_METHODS)[number]

export type BookingStatus = 'held' | 'confirmed' | 'cancelled' | 'expired' | 'completed' | 'no_show' | 'changed' | 'ticket'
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
  /** Staff's reason when the club cancelled it */
  cancelNote: string | null
  /** Money given back (newest first) */
  refunds: CustomerRefund[]
  items: BookingItemDto[]
  /** First start time (UTC ISO) for sorting / countdowns */
  startsAt: string
  canChangeUntil: string
  /** "R-000123" once paid */
  receiptNo: string | null
  /** Open PromptPay QR while the booking is held */
  payment: PendingPayment | null
  /** What is (or was) charged: totalAmount minus the credit, never below 0 */
  amountDue: number
  /** Value brought from the replaced booking or a ticket */
  creditAmount: number
  changeCount: number
  /** Confirmed booking: may the customer change it / turn it into a ticket right now? */
  changesLeft: number
  canChange: boolean
  canTicket: boolean
  canTicketUntil: string
  /** This booking replaces / was replaced by another one */
  replaces: { id: string; code: string } | null
  replacedBy: { id: string; code: string } | null
  /** Ticket used to pay for this booking */
  usedTicket: { id: string; code: string; hours: number } | null
  /** Ticket this booking was turned into */
  ticket: { id: string; code: string } | null
}

export type RefundStatus = 'pending' | 'succeeded' | 'failed'
/** promptpay = back through Stripe (Stripe emails the customer for their bank account); cash / transfer = paid back by staff */
export const REFUND_METHODS = ['promptpay', 'cash', 'transfer'] as const
export type RefundMethod = (typeof REFUND_METHODS)[number]
export type CustomerRefund = { amount: number; method: string; status: RefundStatus; createdAt: string }
export type RefundDto = CustomerRefund & { id: string; provider: string; note: string | null; doneAt: string | null; by: string | null }

/** Staff → Bookings list. */
export type AdminBookingRow = {
  id: string
  code: string
  status: BookingStatus
  source: string
  /** id is null for walk-ins */
  customer: { id: string | null; name: string | null; phone: string | null; shortId: string | null }
  startsAt: string | null
  items: BookingItemDto[]
  totalAmount: number
  amountDue: number
  paidAt: string | null
  paymentMethod: string | null
  receiptNo: string | null
  cancelReason: string | null
  /** THB given back (succeeded or still on its way) */
  refunded: number
}
export const ADMIN_BOOKING_VIEWS = ['upcoming', 'past', 'cancelled', 'all'] as const
export type AdminBookingView = (typeof ADMIN_BOOKING_VIEWS)[number]

export type AdminPaymentDto = { id: string; provider: string; method: string; amount: number; status: string; testMode: boolean; paidAt: string | null; createdAt: string; bookingCode: string }
export type AdminBookingDetail = {
  row: AdminBookingRow
  booking: BookingDto
  customerEmail: string | null
  note: string | null
  cancelNote: string | null
  cancelledAt: string | null
  cancelledBy: string | null
  createdBy: string | null
  /** Payments of this booking and of the bookings it replaced (a change carries the money over) */
  payments: AdminPaymentDto[]
  refunds: RefundDto[]
  /** Paid in total, minus refunds that did not fail */
  refundable: number
  /** Part of `refundable` that can go back through Stripe */
  refundableOnline: number
  /** Stripe asks for the bank account by email: without one, pay back by hand */
  onlineNeedsEmail: boolean
  canCancel: boolean
  /** Paid member booking still on: staff can turn it into a ticket (e.g. court maintenance) */
  canTicket: boolean
  canRefund: boolean
  /** Ticket hours that would be given back on cancelling */
  ticketHoursBack: number
}

export type TicketStatus = 'active' | 'used' | 'expired'
export type TicketDto = {
  id: string
  code: string
  status: TicketStatus
  hours: number
  value: number
  remainingHours: number
  remainingValue: number
  expiresAt: string | null
  createdAt: string
  /** The booking it was made from (only shown to whoever made it) */
  sourceCode: string | null
  /** Received from someone else */
  gifted: boolean
  /** Open "give to a friend" link */
  giftUrl: string | null
  /** A held booking is using it right now (cannot be given away meanwhile) */
  inUse: boolean
}

/** What a gift link shows before it is accepted. */
export type TicketGiftDto = { code: string; hours: number; remainingHours: number; from: string; expiresAt: string | null; status: TicketStatus; own: boolean }

/**
 * THB a ticket covers when k of its remaining hours are used: its value is spread evenly
 * over its hours, but never more than the price of the k most expensive selected hours
 * (a cheaper new time gives no money back; SPEC §6).
 */
export function ticketCredit(t: { remainingHours: number; remainingValue: number }, hourPrices: number[]): { hours: number; credit: number; value: number } {
  const hours = Math.min(t.remainingHours, hourPrices.length)
  if (hours <= 0) return { hours: 0, credit: 0, value: 0 }
  const value = hours === t.remainingHours ? t.remainingValue : Math.round((t.remainingValue * hours) / t.remainingHours)
  const top = [...hourPrices].sort((a, b) => b - a).slice(0, hours).reduce((n, p) => n + p, 0)
  return { hours, credit: Math.min(value, top), value }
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

/** Staff area → Dashboard (SPEC §12 Admin). Court-hours and THB; Bangkok dates. */
export type DashboardMoney = {
  from: Ymd
  /** inclusive */
  to: Ymd
  promptpay: number
  cash: number
  transfer: number
  /** Test payments (staging / dev): not real money, not in `net` */
  test: number
  refunded: number
  /** promptpay + cash + transfer − refunded */
  net: number
  /** Bookings paid in this period */
  bookings: number
}
export type DashboardDto = {
  today: Ymd
  /** Today and the next 6 days */
  days: { date: Ymd; open: boolean; openHours: number; bookedHours: number; walkinHours: number }[]
  todayCounts: { bookings: number; here: number; noShow: number; notMarked: number }
  money: { week: DashboardMoney; lastWeek: DashboardMoney; month: DashboardMoney; lastMonth: DashboardMoney }
  /** Net money taken per day, last 30 days (oldest first) */
  daily: { date: Ymd; net: number }[]
  /** Court-hours booked per starting hour over the last 28 days */
  hours: { minute: number; bookedHours: number }[]
  /** Upcoming bookings (7 days) of members who did not come before */
  risk: { bookingId: string; code: string; date: Ymd; startMinute: number; customer: { id: string; name: string; phone: string | null; shortId: string }; noShows: number; played: number }[]
  attention: {
    refundsWaiting: number
    refundsFailed: number
    /** Money arrived but the booking is not confirmed (hold ran out and the courts were taken) */
    paidNotConfirmed: { bookingId: string; code: string; amount: number }[]
    messagesFailed: number
  }
  members: { total: number; newThisMonth: number }
}
