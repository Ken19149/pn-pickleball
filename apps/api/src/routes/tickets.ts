import { Hono } from 'hono'
import { ApiError } from '../lib/errors.ts'
import { cancelGift, claimGift, createGift, giftInfo, myTickets } from '../lib/tickets.ts'
import { currentUser, requirePermission, requireUser, type AppEnv } from '../middleware.ts'

/** The signed-in customer's tickets (mounted at /api/me/tickets). */
export const ticketRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .use(requirePermission('booking.own'))

  .get('/', async (c) => c.json(await myTickets(currentUser(c).id)))

  /** "Give to a friend": a link anyone signed in can open to take the ticket. */
  .post('/:id/gift', async (c) => c.json({ url: await createGift(c.req.param('id'), currentUser(c).id) }))
  .delete('/:id/gift', async (c) => {
    await cancelGift(c.req.param('id'), currentUser(c).id)
    return c.json({ ok: true })
  })

  .get('/gift/:token', async (c) => c.json(await giftInfo(c.req.param('token'), currentUser(c).id)))
  .post('/gift/:token', async (c) => {
    const token = c.req.param('token')
    if (!/^[A-Za-z0-9_-]{10,64}$/.test(token)) throw new ApiError(404, 'GIFT_INVALID')
    return c.json({ id: await claimGift(token, currentUser(c).id) })
  })
