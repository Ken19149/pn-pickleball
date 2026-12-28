import { Hono } from 'hono'
import { systemStatus } from '../lib/system.ts'
import { requirePermission, requireUser, type AppEnv } from '../middleware.ts'

/** Office / admin: Staff area → System status. */
export const adminSystemRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get('/system', requirePermission('system.view'), async (c) => {
    c.header('cache-control', 'no-store')
    return c.json(await systemStatus())
  })
