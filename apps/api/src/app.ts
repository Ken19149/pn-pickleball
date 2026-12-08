import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { secureHeaders } from 'hono/secure-headers'
import { prisma } from './db.ts'
import { env, webOrigins } from './env.ts'

/** Staging also accepts Cloudflare Pages preview URLs (https://<hash>.<project>.pages.dev). */
function isAllowedOrigin(origin: string): boolean {
  if (webOrigins.includes(origin)) return true
  return env.PNPB_ENV === 'staging' && /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.pages\.dev$/.test(origin)
}

export const app = new Hono()
  .use(logger())
  .use(secureHeaders())
  .use(
    cors({
      origin: (origin) => (isAllowedOrigin(origin) ? origin : null),
      credentials: true,
      maxAge: 600,
    }),
  )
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

/** Exported for the typed web client (hono/client). */
export type AppType = typeof app
