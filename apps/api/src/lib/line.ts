/**
 * LINE Messaging API (the Official Account): push messages to customers.
 * The LINE user ID is the same as the LINE Login `sub` because both channels are
 * under the same provider.
 */
import { getSetting } from './settings.ts'

export class SendError extends Error {
  constructor(
    message: string,
    public retry: boolean,
  ) {
    super(message)
  }
}

/** Push messages. `retryKey` (UUID) makes a retried push arrive only once. */
export async function pushLine(to: string, messages: unknown[], retryKey: string): Promise<void> {
  const token = await getSetting('line.messagingToken')
  if (!token) throw new SendError('LINE Messaging API token is not set', false)
  const res = await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-line-retry-key': retryKey },
    body: JSON.stringify({ to, messages }),
  })
  if (res.ok) return
  // 409 with a retry key = LINE already accepted this exact push earlier.
  if (res.status === 409 && res.headers.get('x-line-accepted-request-id')) return
  const body = (await res.text()).slice(0, 300)
  throw new SendError(`LINE ${res.status}: ${body}`, res.status === 429 || res.status >= 500)
}

/** Name, ID and this month's message use, for the "Test connection" button. */
export async function lineBotStatus(): Promise<{ ok: boolean; message: string }> {
  const token = await getSetting('line.messagingToken')
  if (!token) return { ok: false, message: 'Messaging API channel access token is not set' }
  const h = { authorization: `Bearer ${token}` }
  const info = await fetch('https://api.line.me/v2/bot/info', { headers: h })
  if (!info.ok) return { ok: false, message: `LINE rejected the token (${info.status}): ${(await info.text()).slice(0, 200)}` }
  const bot = (await info.json()) as { displayName?: string; basicId?: string }
  const [quota, used] = await Promise.all([
    fetch('https://api.line.me/v2/bot/message/quota', { headers: h }).then((r) => (r.ok ? (r.json() as Promise<{ type: string; value?: number }>) : null)),
    fetch('https://api.line.me/v2/bot/message/quota/consumption', { headers: h }).then((r) => (r.ok ? (r.json() as Promise<{ totalUsage: number }>) : null)),
  ])
  const limit = quota?.type === 'limited' ? String(quota.value) : 'no limit'
  return { ok: true, message: `${bot.displayName ?? '?'} (${bot.basicId ?? '?'}) · messages sent this month: ${used?.totalUsage ?? '?'} / ${limit}` }
}
