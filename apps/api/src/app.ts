import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { secureHeaders } from 'hono/secure-headers'
import { getAuth } from './auth.ts'
import { prisma } from './db.ts'
import { env, webOrigins } from './env.ts'
import { ApiError } from './lib/errors.ts'
import { loadSession } from './middleware.ts'
import { adminRoutes } from './routes/admin.ts'
import { adminBookingRoutes } from './routes/admin-bookings.ts'
import { adminContentRoutes } from './routes/admin-content.ts'
import { adminDashboardRoutes } from './routes/admin-dashboard.ts'
import { adminBackupRoutes } from './routes/admin-backups.ts'
import { adminSystemRoutes } from './routes/admin-system.ts'
import { backupBusy } from './backup.ts'
import { scheduleRoutes } from './routes/admin-schedule.ts'
import { ticketRoutes } from './routes/tickets.ts'
import { bookingRoutes } from './routes/bookings.ts'
import { meRoutes } from './routes/me.ts'
import { publicRoutes } from './routes/public.ts'
import { webhookRoutes } from './routes/webhooks.ts'

/** Staging also accepts Cloudflare Workers URLs (https://<worker>.<account>.workers.dev). */
function isAllowedOrigin(origin: string): boolean {
  if (webOrigins.includes(origin)) return true
  return env.PNPB_ENV === 'staging' && /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(origin)
}

export const app = new Hono()
  .use(logger())
  .use(secureHeaders())
  .use(
    cors({
      origin: (origin) => (isAllowedOrigin(origin) ? origin : null),
      credentials: true,
      allowHeaders: ['content-type'],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      maxAge: 600,
    }),
  )
  // While a backup is being restored the database is empty for a moment: everything waits.
  .use('/api/*', async (_c, next) => {
    if (backupBusy() === 'restore') throw new ApiError(503, 'MAINTENANCE')
    await next()
  })
  .get('/', (c) => c.json({ name: 'pnpb-api', env: env.PNPB_ENV, version: env.APP_VERSION }))
  .get('/health', async (c) => {
    let db = false
    try {
      await prisma.$queryRaw`SELECT 1`
      db = true
    } catch (err) {
      const e = err as { code?: string; message?: string }
      console.error(`health: database check failed (${e.code ?? e.message?.split('\n')[0]})`)
    }
    return c.json(
      { status: db ? 'ok' : 'degraded', env: env.PNPB_ENV, version: env.APP_VERSION, db },
      db ? 200 : 503,
    )
  })
  // Better Auth: sign-up/in, LINE, email verification, password reset, sessions
  .on(['GET', 'POST'], '/api/auth/*', async (c) => (await getAuth()).handler(c.req.raw))
  .route('/api/public', publicRoutes)
  .route('/api/webhooks', webhookRoutes)
  .use('/api/me/*', loadSession)
  .use('/api/admin/*', loadSession)
  .route('/api/me/bookings', bookingRoutes)
  .route('/api/me/tickets', ticketRoutes)
  .route('/api/me', meRoutes)
  .route('/api/admin', scheduleRoutes)
  .route('/api/admin', adminBookingRoutes)
  .route('/api/admin', adminContentRoutes)
  .route('/api/admin', adminDashboardRoutes)
  .route('/api/admin', adminBackupRoutes)
  .route('/api/admin', adminSystemRoutes)
  .route('/api/admin', adminRoutes)

app.onError((err, c) => {
  if (err instanceof ApiError) {
    return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status)
  }
  console.error(err)
  return c.json({ error: { code: 'INTERNAL', message: 'Internal error' } }, 500)
})

export type AppType = typeof app
