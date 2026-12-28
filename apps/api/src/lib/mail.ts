import { DEFAULT_LOCALE, isPlaceholderEmail, type Locale, type TextKey } from '@pnpb/shared'
import { serverText } from './texts.ts'
import { getSetting } from './settings.ts'
import { env } from '../env.ts'

type Mail = { to: string; subject: string; html: string; text: string }

/** Sends through Resend. Without an API key (or to a placeholder address) it only logs. */
export async function sendMail(mail: Mail): Promise<boolean> {
  if (isPlaceholderEmail(mail.to)) return false
  const apiKey = await getSetting('resend.apiKey')
  const from = (await getSetting('email.from')) || 'PN Pickleball Club <no-reply@pnpickleballclub.com>'
  if (!apiKey) {
    console.warn(`[mail] NOT SENT (Resend API key not set) to=${mail.to} subject="${mail.subject}"`)
    if (env.PNPB_ENV === 'dev') console.warn(`[mail] ${mail.text}`)
    return false
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, html: mail.html, text: mail.text }),
  })
  if (!res.ok) {
    console.error(`[mail] Resend error ${res.status}: ${await res.text()}`)
    return false
  }
  return true
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** One simple, mobile-friendly email layout: title, paragraphs, optional button. */
export function renderMail(opts: {
  locale: string
  subjectKey: TextKey
  subjectVars?: Record<string, string>
  paragraphs: { key: TextKey; vars?: Record<string, string> }[]
  /** Details shown in a box, e.g. booking code and times */
  lines?: string[]
  button?: { key: TextKey; url: string }
  footerKey?: TextKey
}): Omit<Mail, 'to'> {
  const locale = (opts.locale || DEFAULT_LOCALE) as Locale
  const t = (k: TextKey, v?: Record<string, string>) => serverText(locale, k, v)
  const subject = t(opts.subjectKey, opts.subjectVars)
  const lines = opts.lines ?? []
  const paras = opts.paragraphs.map((p) => t(p.key, p.vars))
  const footer = t(opts.footerKey ?? 'email.footer')
  const html = `<!doctype html><html><body style="margin:0;background:#eef4ff;font-family:system-ui,-apple-system,'Noto Sans Thai',sans-serif">
<div style="max-width:520px;margin:0 auto;padding:24px 16px">
<div style="background:#071e64;color:#fff;border-radius:12px 12px 0 0;padding:16px 20px;font-size:18px;font-weight:700;border-bottom:4px solid #70ea58">PN Pickleball Club</div>
<div style="background:#fff;border-radius:0 0 12px 12px;padding:20px;color:#1a1a1a;font-size:16px;line-height:1.6">
<h1 style="font-size:20px;margin:0 0 12px">${esc(subject)}</h1>
${paras.map((p) => `<p style="margin:0 0 12px">${esc(p)}</p>`).join('\n')}
${lines.length ? `<div style="background:#eef4ff;border-radius:8px;padding:12px 16px;margin:16px 0">${lines.map((l) => `<div style="margin:2px 0">${esc(l)}</div>`).join('')}</div>` : ''}
${opts.button ? `<p style="margin:20px 0"><a href="${esc(opts.button.url)}" style="display:inline-block;background:#1255bd;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:700">${esc(t(opts.button.key))}</a></p><p style="font-size:13px;color:#555;word-break:break-all">${esc(opts.button.url)}</p>` : ''}
<p style="font-size:13px;color:#666;margin-top:20px">${esc(footer)}</p>
</div></div></body></html>`
  const textBody = [subject, '', ...paras, ...(lines.length ? ['', ...lines] : []), ...(opts.button ? ['', `${t(opts.button.key)}: ${opts.button.url}`] : []), '', footer].join('\n')
  return { subject, html, text: textBody }
}
