import { Hono } from 'hono'
import { dashboard } from '../lib/dashboard.ts'
import { requirePermission, requireUser, type AppEnv } from '../middleware.ts'

/** Office / admin: Staff area → Dashboard. */
export const adminDashboardRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get('/dashboard', requirePermission('reports.view'), async (c) => {
    c.header('cache-control', 'no-store')
    return c.json(await dashboard())
  })
