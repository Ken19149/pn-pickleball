import { Hono } from 'hono'
import { DEFAULT_LOCALE, DEFAULT_PAGES, fillPage, isLocale, isPageSlug, isYmd, type BookingInfo, type DayAvailability, type PageDto, type PublicConfig } from '@pnpb/shared'
import { prisma } from '../db.ts'
import { env } from '../env.ts'
import { activeCourts, bookingWindow, dayAvailability, getRules, loadPricing } from '../lib/booking.ts'
import { ApiError } from '../lib/errors.ts'
import { currentProvider } from '../lib/payments.ts'
import { getSetting } from '../lib/settings.ts'
import { reloadTextOverrides, textOverrides, textVersion } from '../lib/texts.ts'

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
  /** Texts changed by staff (only those); the app has the rest built in. */
  .get('/texts', async (c) => {
    if (textVersion() === '0') await reloadTextOverrides() // first call in this process
    const version = textVersion()
    // Ask every time (a 304 when nothing changed), so staff edits show at once.
    c.header('cache-control', 'no-cache')
    c.header('etag', `"${version}"`)
    if (c.req.header('if-none-match') === `"${version}"`) return c.body(null, 304)
    return c.json({ version, overrides: textOverrides() })
  })
  /** Rules / privacy / terms in one language (Thai when that language has none). */
  .get('/pages/:slug', async (c) => {
    const slug = c.req.param('slug')
    if (!isPageSlug(slug)) throw new ApiError(404, 'NOT_FOUND')
    const want = c.req.query('locale')
    const locale = isLocale(want) ? want : DEFAULT_LOCALE
    const [rows, rules] = await Promise.all([prisma.page.findMany({ where: { slug } }), getRules()])
    const saved = (l: string) => rows.find((r) => r.locale === l && r.body.trim())
    // A saved Thai page beats the shipped draft of another language: it is the club's own text.
    const row = saved(locale) ?? (rows.length ? saved(DEFAULT_LOCALE) : undefined)
    const shownLocale = row ? (row.locale as PageDto['locale']) : locale
    const content = row ?? DEFAULT_PAGES[slug][locale]
    const body: PageDto = { slug, locale, shownLocale, title: content.title, body: fillPage(content.body, rules), updatedAt: row?.updatedAt.toISOString() ?? null }
    c.header('cache-control', 'no-cache')
    return c.json(body)
  })
