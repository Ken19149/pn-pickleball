import { Hono } from 'hono'
import { handleStripeWebhook } from '../lib/payments.ts'
import { beat } from '../lib/heartbeat.ts'

/** Calls from other services. Each one checks its own signature. */
export const webhookRoutes = new Hono().post('/stripe', async (c) => {
  const signature = c.req.header('stripe-signature')
  // Without Stripe's signature header it is not Stripe (a bot or a manual test): refuse it,
  // but do not let it turn System status red.
  if (!signature) return c.json({ received: false }, 400)
  const status = await handleStripeWebhook(await c.req.text(), signature)
  await beat('webhook.stripe', status === 200 ? undefined : `answered ${status} (signature or webhook secret wrong?)`)
  return c.json({ received: status === 200 }, status as 200 | 400)
})
