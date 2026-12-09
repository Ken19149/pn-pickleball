import { Hono } from 'hono'
import { isYmd, type BookingInfo, type DayAvailability, type PublicConfig } from '@pnpb/shared'
import { env } from '../env.ts'
import { activeCourts, bookingWindow, dayAvailability, loadPricing } from '../lib/booking.ts'
import { ApiError } from '../lib/errors.ts'
import { currentProvider } from '../lib/payments.ts'
import { getSetting } from '../lib/settings.ts'

/** Configuration the web app needs before anyone signs in. */
export const publicRoutes = new Hono().get('/config', async (c) => {
  const [lineId, lineSecret, liffId, payments] = await Promise.all([
    getSetting('line.channelId'),
    getSetting('line.channelSecret'),
    getSetting('line.liffId'),
    currentProvider(),
  ])
  const body: PublicConfig = {
    env: env.PNPB_ENV,
    version: env.APP_VERSION,
    line: { enabled: !!(lineId && lineSecret), liffId: liffId || null },
    email: { enabled: true },
    payments: !!payments,
  }
  c.header('cache-control', 'public, max-age=60')
  return c.json(body)
})
  /** Rules, courts and prices for the booking page. */
  .get('/booking-info', async (c) => {
    const [{ rules, today, lastDate }, courts, pricing] = await Promise.all([bookingWindow(), activeCourts(), loadPricing()])
    const body: BookingInfo = {
      rules,
      today,
      lastDate,
      courts,
      bands: pricing.bands,
      promotions: pricing.promotions.filter((p) => p.endDate >= today),
    }
    c.header('cache-control', 'no-store')
    return c.json(body)
  })
  /** Free / booked grid for one date. No customer details. */
  .get('/availability', async (c) => {
    const date = c.req.query('date')
    if (!isYmd(date)) throw new ApiError(400, 'VALIDATION')
    const { bookings: _omit, ...day } = await dayAvailability(date)
    c.header('cache-control', 'no-store')
    return c.json(day satisfies DayAvailability)
  })
