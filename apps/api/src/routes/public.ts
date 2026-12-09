import { Hono } from 'hono'
import type { PublicConfig } from '@pnpb/shared'
import { env } from '../env.ts'
import { getSetting } from '../lib/settings.ts'

/** Configuration the web app needs before anyone signs in. */
export const publicRoutes = new Hono().get('/config', async (c) => {
  const [lineId, lineSecret, liffId] = await Promise.all([
    getSetting('line.channelId'),
    getSetting('line.channelSecret'),
    getSetting('line.liffId'),
  ])
  const body: PublicConfig = {
    env: env.PNPB_ENV,
    version: env.APP_VERSION,
    line: { enabled: !!(lineId && lineSecret), liffId: liffId || null },
    email: { enabled: true },
  }
  c.header('cache-control', 'public, max-age=60')
  return c.json(body)
})
