/** Settings editable in Admin → Integrations. Each environment has its own values. */
export const INTEGRATION_SETTINGS = [
  { key: 'line.channelId', group: 'line', secret: false, hint: 'LINE Login channel → Basic settings → Channel ID' },
  { key: 'line.channelSecret', group: 'line', secret: true, hint: 'LINE Login channel → Basic settings → Channel secret' },
  { key: 'line.liffId', group: 'line', secret: false, hint: 'LINE Login channel → LIFF → LIFF ID (e.g. 1234567890-AbCdEfGh)' },
  { key: 'line.messagingToken', group: 'line', secret: true, hint: 'Messaging API channel → Messaging API → Channel access token (long-lived) → Issue' },
  { key: 'stripe.secretKey', group: 'payments', secret: true, hint: 'Stripe → Developers → API keys → Secret or restricted key (sk_test_… / rk_test_… on staging, sk_live_… / rk_live_… on production)' },
  { key: 'stripe.webhookSecret', group: 'payments', secret: true, hint: 'Stripe → Developers → Webhooks → your endpoint → Signing secret (whsec_…)' },
  { key: 'resend.apiKey', group: 'email', secret: true, hint: 'resend.com → API Keys (sending access)' },
  { key: 'email.from', group: 'email', secret: false, hint: 'PN Pickleball Club <no-reply@pnpickleballclub.com>' },
  { key: 'notify.confirmed.line', group: 'notifications', secret: false, boolean: true, default: 'true', hint: '' },
  { key: 'notify.confirmed.email', group: 'notifications', secret: false, boolean: true, default: 'true', hint: '' },
  { key: 'notify.cancelled.line', group: 'notifications', secret: false, boolean: true, default: 'true', hint: '' },
  { key: 'notify.cancelled.email', group: 'notifications', secret: false, boolean: true, default: 'true', hint: '' },
  { key: 'notify.reminder.line', group: 'notifications', secret: false, boolean: true, default: 'true', hint: '' },
  { key: 'notify.reminder.hours', group: 'notifications', secret: false, default: '2', hint: '1–48' },
  { key: 'r2.accountId', group: 'backup', secret: false, hint: 'Cloudflare dashboard → R2 Object Storage → Account details → Account ID' },
  { key: 'r2.bucket', group: 'backup', secret: false, hint: 'R2 → Create bucket, e.g. pnpb-backups (one bucket can hold staging and production: each goes in its own folder)' },
  { key: 'r2.accessKeyId', group: 'backup', secret: false, hint: 'R2 → Manage API tokens → Create Account API token → Object Read & Write, this bucket only → Access Key ID' },
  { key: 'r2.secretAccessKey', group: 'backup', secret: true, hint: 'Shown once, on the same page as the Access Key ID → Secret Access Key' },
  { key: 'security.operatorRequires2fa', group: 'security', secret: false, boolean: true, hint: '' },
] as const

export type IntegrationKey = (typeof INTEGRATION_SETTINGS)[number]['key']
export type IntegrationGroup = (typeof INTEGRATION_SETTINGS)[number]['group']

/** Value used when a setting has never been saved. */
export function settingDefault(key: string): string | null {
  const def = INTEGRATION_SETTINGS.find((d) => d.key === key)
  return def && 'default' in def ? def.default : null
}
