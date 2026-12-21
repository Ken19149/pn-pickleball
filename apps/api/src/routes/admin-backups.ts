import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { Hono } from 'hono'
import { z } from 'zod'
import { backupFile, backupNow, backupsOverview, fetchFromOffsite, restoreBackup, syncOffsiteNow } from '../backup.ts'
import { env } from '../env.ts'
import { audit } from '../lib/audit.ts'
import { ApiError } from '../lib/errors.ts'
import { requestInfo } from '../lib/request-info.ts'
import { currentUser, requirePermission, requireStepUp, requireUser, type AppEnv } from '../middleware.ts'

/** Admin: Staff area → Backups. Download and restore need a fresh 2FA code. */
export const adminBackupRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .use('/backups/*', requirePermission('backup.manage'))
  .use('/backups', requirePermission('backup.manage'))
  .get('/backups', async (c) => {
    c.header('cache-control', 'no-store')
    return c.json(await backupsOverview())
  })
  .post('/backups', async (c) => {
    const b = await backupNow()
    await audit({ actorId: currentUser(c).id, action: 'backup.create', entity: 'backup', entityId: b.name, after: { offsite: b.offsite }, ip: requestInfo(c.req.raw.headers).ip })
    return c.json(b)
  })
  /** Copy what is missing to R2 now (the worker also does this every hour). */
  .post('/backups/offsite/sync', async (c) => {
    const r = await syncOffsiteNow()
    if (!r) throw new ApiError(409, 'INVALID_STATE', 'Off-site copies are not set up')
    if (r.copied.length || r.removed.length)
      await audit({ actorId: currentUser(c).id, action: 'backup.offsite_sync', entity: 'backup', after: r, ip: requestInfo(c.req.raw.headers).ip })
    return c.json(r)
  })
  /** A backup that is only in R2 → onto this server (then it can be downloaded or restored). */
  .post('/backups/:name/fetch', async (c) => {
    const name = c.req.param('name')
    const r = await fetchFromOffsite(name)
    await audit({ actorId: currentUser(c).id, action: 'backup.fetch', entity: 'backup', entityId: name, ip: requestInfo(c.req.raw.headers).ip })
    return c.json(r)
  })
  .get('/backups/:name/download', requireStepUp, async (c) => {
    const name = c.req.param('name')
    const { file, size } = await backupFile(name)
    await audit({ actorId: currentUser(c).id, action: 'backup.download', entity: 'backup', entityId: name, ip: requestInfo(c.req.raw.headers).ip })
    return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(size),
        'content-disposition': `attachment; filename="${name}"`,
        'cache-control': 'no-store',
      },
    })
  })
  .post('/backups/:name/restore', requireStepUp, async (c) => {
    const name = c.req.param('name')
    const body = z.object({ confirm: z.string() }).parse(await c.req.json())
    // Type the environment's name, like `./pnpb restore`.
    if (body.confirm.trim().toLowerCase() !== env.PNPB_ENV) throw new ApiError(400, 'CONFIRM_MISMATCH')
    const actor = currentUser(c)
    const ip = requestInfo(c.req.raw.headers).ip
    try {
      const r = await restoreBackup(name)
      // Written after the restore, so the restored database keeps a record of it.
      await audit({ actorId: null, action: 'backup.restore', entity: 'backup', entityId: name, after: { by: actor.email, byName: actor.name, safety: r.safety }, ip })
      return c.json(r)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'RESTORE_FAILED') {
        await audit({ actorId: actor.id, action: 'backup.restore_failed', entity: 'backup', entityId: name, after: { error: err.message.slice(0, 500) }, ip }).catch(() => {})
      }
      throw err
    }
  })
