/** Settings editable in Admin → Integrations. Each environment has its own values. */
export const INTEGRATION_SETTINGS = [
  { key: 'line.channelId', group: 'line', secret: false, hint: 'LINE Login channel → Basic settings → Channel ID' },
  { key: 'line.channelSecret', group: 'line', secret: true, hint: 'LINE Login channel → Basic settings → Channel secret' },
  { key: 'line.liffId', group: 'line', secret: false, hint: 'LINE Login channel → LIFF → LIFF ID (e.g. 1234567890-AbCdEfGh)' },
  { key: 'resend.apiKey', group: 'email', secret: true, hint: 'resend.com → API Keys (sending access)' },
  { key: 'email.from', group: 'email', secret: false, hint: 'PN Pickleball Club <no-reply@pnpickleballclub.com>' },
  { key: 'security.operatorRequires2fa', group: 'security', secret: false, boolean: true, hint: '' },
] as const

export type IntegrationKey = (typeof INTEGRATION_SETTINGS)[number]['key']
export type IntegrationGroup = (typeof INTEGRATION_SETTINGS)[number]['group']
