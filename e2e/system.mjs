// Browser check: office sees the system status page (heartbeats are put in by the run script).
// Needs the dev API (3000), vite (5173), the dev database and Playwright.
// Users office@e2e.test (office, no 2FA yet) and op@e2e.test (operator) must exist.
import { createHmac } from 'node:crypto'
import { chromium } from 'playwright'
const WEB = 'http://localhost:5173', API = 'http://localhost:3000'
const shots = process.env.SHOTS ?? '.'
const browser = await chromium.launch()
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1 } else console.log('ok  ', m) }
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth)

function totp(secret, t = Date.now()) {
  const bits = [...secret.replace(/=+$/, '')].map((ch) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(Math.floor(t / 30_000)))
  const h = createHmac('sha1', key).update(msg).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
async function context({ locale = 'en', zoom = 1, email } = {}) {
  const ctx = await browser.newContext(phone)
  if (email) {
    const r = await ctx.request.post(`${API}/api/auth/sign-in/email`, { headers: { origin: WEB }, data: { email, password: 'Password123!' } })
    if (!r.ok()) throw new Error(`login ${email} ${r.status()}`)
  }
  await ctx.addInitScript(([l, z]) => { localStorage.setItem('locale', l); addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${z * 100}%` }) }, [locale, zoom])
  const page = await ctx.newPage()
  page.setDefaultTimeout(10_000)
  page.on('pageerror', (e) => ok(false, `page error: ${e.message}`))
  page.on('dialog', (d) => d.accept())
  return { ctx, page }
}
const post = async (ctx, path, data = {}) => {
  const r = await ctx.request.post(`${API}${path}`, { headers: { origin: WEB }, data })
  if (!r.ok()) throw new Error(`${path} ${r.status()} ${await r.text()}`)
  return r.json()
}

const office = await context({ email: 'office@e2e.test' })
const setup = await post(office.ctx, '/api/me/2fa/setup')
const { recoveryCodes } = await post(office.ctx, '/api/me/2fa/enable', { code: totp(setup.secret) })
const o = office.page
await o.goto(`${WEB}/admin/system`)
await o.getByRole('heading', { name: 'System status' }).waitFor()
const status = o.getByRole('status')
// the failing job (seeded) and off-site backup copies not set up (dev has no R2)
ok(/^2 things to check/.test(await status.innerText()), `summary: ${(await status.innerText()).split('\n')[0]}`)
const row = (name) => o.getByRole('listitem').filter({ has: o.getByRole('heading', { name, exact: true }) })
ok(await row('Backups').getByText(/Off-site copies are not set up/).isVisible(), 'backups: off-site copies not set up')
ok(await row('Database').getByText('Working').first().isVisible(), 'database working')
ok(await row('Background jobs').getByText('The last run failed: ticket table locked').isVisible(), 'failing job shows its error')
ok(await row('Background jobs').getByText('Release unpaid bookings').isVisible(), 'jobs named in plain words')
ok((await o.getByRole('link', { name: 'Backups' }).count()) === 0, 'office: no link to the admin-only backups page')
ok((await overflow(o)) <= 0, 'phone: no sideways overflow')
await o.screenshot({ path: `${shots}/system.png`, fullPage: true })

const staff = async (opts) => {
  const x = await context({ ...opts, email: 'office@e2e.test' })
  await post(x.ctx, '/api/me/2fa/verify', { code: recoveryCodes.pop() })
  return x
}
const big = await staff({ zoom: 2 })
await big.page.goto(`${WEB}/admin/system`)
await big.page.getByRole('heading', { name: 'System status' }).waitFor()
ok((await overflow(big.page)) <= 0, '200 % text: no sideways overflow')
await big.page.screenshot({ path: `${shots}/system-big.png`, fullPage: true })
const th = await staff({ locale: 'th' })
await th.page.goto(`${WEB}/admin/system`)
await th.page.getByRole('heading', { name: 'สถานะระบบ' }).waitFor()
await th.page.screenshot({ path: `${shots}/system-th.png`, fullPage: true })
ok(true, 'Thai page renders')

await browser.close()
