import { Hono } from 'hono'
import { handleStripeWebhook } from '../lib/payments.ts'
import { beat } from '../lib/heartbeat.ts'

/** Calls from other services. Each one checks its own signature. */
export const webhookRoutes = new Hono().post('/stripe', async (c) => {
  const status = await handleStripeWebhook(await c.req.text(), c.req.header('stripe-signature'))
  await beat('webhook.stripe', status === 200 ? undefined : `answered ${status} (signature or webhook secret wrong?)`)
  return c.json({ received: status === 200 }, status as 200 | 400)
})
