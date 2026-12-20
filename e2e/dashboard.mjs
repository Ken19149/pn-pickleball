// Browser check: office lands on the dashboard; charts, tooltips, table view, large text, Thai.
// Needs the dev API (3000), vite (5173), the dev database and Playwright.
// Users office@e2e.test (office, no 2FA yet) and cust@e2e.test, password Password123!, must exist.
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

// some data: the customer books tomorrow 10:00–12:00 and pays with the test stand-in
const cust = await context({ email: 'cust@e2e.test' })
const info = await (await cust.ctx.request.get(`${API}/api/public/booking-info`)).json()
const day = new Date(Date.parse(`${info.today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
const held = await post(cust.ctx, '/api/me/bookings', { slots: [{ courtId: 1, date: day, minute: 600 }, { courtId: 1, date: day, minute: 660 }] })
await post(cust.ctx, `/api/me/bookings/${held.id}/pay`)
await post(cust.ctx, `/api/me/bookings/${held.id}/test-pay`)

const office = await context({ email: 'office@e2e.test' })
const setup = await post(office.ctx, '/api/me/2fa/setup')
const { recoveryCodes } = await post(office.ctx, '/api/me/2fa/enable', { code: totp(setup.secret) })
const o = office.page
await o.goto(`${WEB}/admin`)
await o.waitForURL(/\/admin\/dashboard$/)
await o.getByRole('heading', { name: 'Dashboard' }).waitFor()
ok(true, 'office lands on the dashboard')
ok(await o.getByText('Not counted:', { exact: false }).isVisible(), 'test payments are named as not real money')
const next7 = o.locator('section, div').filter({ has: o.getByRole('heading', { name: 'Next 7 days: courts booked' }) }).last()
const cols = next7.getByRole('listitem')
ok((await cols.count()) === 7, 'seven days in the chart')
await cols.nth(1).focus()
const tip = cols.nth(1).getByRole('tooltip')
ok(await tip.isVisible(), 'tooltip on keyboard focus')
ok(/court-hours booked/.test(await tip.innerText()), `tooltip says what is booked: ${(await tip.innerText()).replace(/\n/g, ' | ')}`)
await o.screenshot({ path: `${shots}/dash-tip.png` })
await next7.getByRole('button', { name: 'Show as a table' }).click()
ok((await next7.getByRole('row').count()) === 8, 'table view lists every day')
ok((await overflow(o)) <= 0, 'phone: no sideways overflow')
await o.screenshot({ path: `${shots}/dash.png`, fullPage: true })

const staff = async (opts) => {
  const x = await context({ ...opts, email: 'office@e2e.test' })
  await post(x.ctx, '/api/me/2fa/verify', { code: recoveryCodes.pop() })
  return x
}
const big = await staff({ zoom: 2 })
await big.page.goto(`${WEB}/admin/dashboard`)
await big.page.getByRole('heading', { name: 'Dashboard' }).waitFor()
await big.page.getByRole('heading', { name: 'Busiest hours' }).waitFor()
ok((await overflow(big.page)) <= 0, '200 % text: no sideways overflow')
await big.page.screenshot({ path: `${shots}/dash-big.png`, fullPage: true })
const th = await staff({ locale: 'th' })
await th.page.goto(`${WEB}/admin/dashboard`)
await th.page.getByRole('heading', { name: 'ภาพรวม' }).waitFor()
await th.page.screenshot({ path: `${shots}/dash-th.png`, fullPage: true })
ok(true, 'Thai dashboard renders')

await browser.close()
