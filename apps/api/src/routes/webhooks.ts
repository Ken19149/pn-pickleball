import { Hono } from 'hono'
import { handleStripeWebhook } from '../lib/payments.ts'

/** Calls from other services. Each one checks its own signature. */
export const webhookRoutes = new Hono().post('/stripe', async (c) => {
  const status = await handleStripeWebhook(await c.req.text(), c.req.header('stripe-signature'))
  return c.json({ received: status === 200 }, status as 200 | 400)
})
