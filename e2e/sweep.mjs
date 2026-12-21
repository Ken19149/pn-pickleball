// Large-text sweep: every page, as visitor / member / admin, in Thai, English and Chinese, on a
// phone at 100 % and 200 % text. Reports sideways overflow (and what causes it), page and
// console errors, and text keys shown instead of text. Screenshots only of pages with a problem.
// Needs the dev API (3000), vite (5173), the dev database, Playwright, and keys.json (all text
// keys) next to this file. Users cust@e2e.test, office@e2e.test, admin@e2e.test (admin, no 2FA yet).
import { createHmac } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright'
const WEB = 'http://localhost:5173', API = 'http://localhost:3000'
const shots = `${process.env.SHOTS ?? '.'}/sweep`
mkdirSync(shots, { recursive: true })
const KEYS = JSON.parse(readFileSync(new URL('./keys.json', import.meta.url), 'utf8')).filter((k) => k.includes('.'))
const browser = await chromium.launch()
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
function totp(secret, t = Date.now()) {
  const bits = [...secret.replace(/=+$/, '')].map((ch) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(Math.floor(t / 30_000)))
  const h = createHmac('sha1', key).update(msg).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

async function signedIn(email) {
  const ctx = await browser.newContext(phone)
  const r = await ctx.request.post(`${API}/api/auth/sign-in/email`, { headers: { origin: WEB }, data: { email, password: 'Password123!' } })
  if (!r.ok()) throw new Error(`login ${email} ${r.status()}`)
  return ctx
}
const post = async (ctx, path, data = {}) => {
  const r = await ctx.request.post(`${API}${path}`, { headers: { origin: WEB }, data })
  if (!r.ok()) throw new Error(`${path} ${r.status()} ${await r.text()}`)
  return r.json()
}

// Data for the pages that need it: a member, and a booking made for them at the counter.
const adminCtx = await signedIn('admin@e2e.test')
const setup = await post(adminCtx, '/api/me/2fa/setup')
const { recoveryCodes } = await post(adminCtx, '/api/me/2fa/enable', { code: totp(setup.secret) })
const cust = (await (await adminCtx.request.get(`${API}/api/admin/users?q=cust@e2e.test`)).json()).users[0]
const day = new Date(Date.now() + 7 * 3600_000 + 3 * 86400_000).toISOString().slice(0, 10)
const booking = await post(adminCtx, '/api/admin/schedule/bookings', { userId: cust.id, payment: 'cash', slots: [{ courtId: 1, date: day, minute: 600 }, { courtId: 1, date: day, minute: 660 }] })
await adminCtx.close()

const PAGES = {
  visitor: ['/', '/book', '/login', '/signup', '/forgot-password', '/reset-password?token=x', '/rules', '/privacy', '/terms', '/does-not-exist'],
  member: ['/', '/book', '/bookings', `/bookings/${booking.id}`, `/bookings/${booking.id}/receipt`, '/tickets', '/profile'],
  admin: [
    '/admin/dashboard', '/admin/today', `/admin/today?date=${day}`, '/admin/week', '/admin/bookings', `/admin/bookings/${booking.id}`,
    `/admin/bookings/new?user=${cust.id}&date=${day}`, '/admin/schedule', '/admin/pricing', '/admin/users', `/admin/users/${cust.id}`,
    '/admin/texts', '/admin/pages', '/admin/audit', '/admin/integrations', '/admin/backups', '/admin/system', '/staff/security',
  ],
}

const problems = []
let visited = 0
for (const role of Object.keys(PAGES)) {
  for (const locale of ['th', 'en', 'zh']) {
    for (const zoom of [1, 2]) {
      const ctx = role === 'visitor' ? await browser.newContext(phone) : await signedIn(role === 'admin' ? 'admin@e2e.test' : 'cust@e2e.test')
      if (role === 'admin') await post(ctx, '/api/me/2fa/verify', { code: recoveryCodes.pop() })
      await ctx.addInitScript(([l, z]) => { localStorage.setItem('locale', l); addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${z * 100}%` }) }, [locale, zoom])
      const page = await ctx.newPage()
      page.setDefaultTimeout(15_000)
      let errors = []
      page.on('pageerror', (e) => errors.push(`page error: ${e.message}`))
      page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text().slice(0, 200)}`) })
      for (const path of PAGES[role]) {
        errors = []
        visited++
        await page.goto(`${WEB}${path}`)
        await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {})
        await page.waitForTimeout(300)
        const found = await page.evaluate((keys) => {
          const vw = document.documentElement.clientWidth
          const overflow = document.documentElement.scrollWidth - vw
          // Elements sticking out on the right, unless inside something that scrolls sideways on purpose
          const scrolls = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return true } return false }
          const culprits = overflow > 0
            ? [...document.body.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > vw + 1 && !scrolls(el) && el.children.length === 0)
                .slice(0, 4).map((el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ').slice(0, 3).join('.') : ''} "${(el.textContent || '').trim().slice(0, 40)}"`)
            : []
          // Keys and action names inside <code> are shown on purpose (Texts editor, activity log)
          const copy = document.body.cloneNode(true)
          copy.querySelectorAll('code').forEach((c) => c.remove())
          const text = copy.textContent
          const rawKeys = keys.filter((k) => text.includes(k)).slice(0, 5)
          return { overflow, culprits, rawKeys }
        }, KEYS)
        const issues = []
        if (found.overflow > 0) issues.push(`overflow ${found.overflow}px ${found.culprits.join(' | ')}`)
        if (found.rawKeys.length) issues.push(`raw text keys: ${found.rawKeys.join(', ')}`)
        issues.push(...[...new Set(errors)])
        if (issues.length) {
          const file = `${role}-${locale}-${zoom * 100}${path.replace(/[^a-z0-9]+/gi, '_')}.png`.slice(0, 120)
          await page.screenshot({ path: `${shots}/${file}`, fullPage: true })
          problems.push({ role, locale, zoom: `${zoom * 100}%`, path, issues, file })
        }
      }
      await ctx.close()
    }
  }
}
await browser.close()
console.log(`visited ${visited} pages, ${problems.length} with a problem`)
for (const p of problems) console.log(`PROBLEM ${p.role} ${p.locale} ${p.zoom} ${p.path}\n   ${p.issues.join('\n   ')}\n   shot: ${p.file}`)
if (problems.length) process.exitCode = 1
