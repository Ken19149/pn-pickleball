// Browser check: office books for a member who pays at the counter; the member sees it; the counter takes the money.
// Needs the dev API (3000), vite (5173), the dev database and Playwright.
// Users office@e2e.test (office, no 2FA yet) and cust@e2e.test (customer, named "E2E cust") must exist.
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
await o.goto(`${WEB}/admin/bookings`)
await o.getByRole('link', { name: 'Book for a member' }).click()
await o.getByLabel('Find the member').fill('cust@e2e.test')
await o.getByRole('button', { name: /^E2E/ }).click()
await o.waitForURL(/user=/)
await o.getByRole('heading', { name: /^Book for E2E/ }).waitFor()
await o.getByRole('button', { name: 'Next day' }).click()
await o.getByRole('button', { name: /10:00–11:00/ }).first().click()
await o.getByRole('button', { name: /11:00–12:00/ }).first().click()
ok(await o.getByText('Chosen (2 court-hours)').isVisible(), 'two hours chosen')
await o.getByLabel(/Pays at the counter when they come/).check()
ok((await overflow(o)) <= 0, 'phone: no sideways overflow')
await o.screenshot({ path: `${shots}/staffbook.png`, fullPage: true })
await o.getByRole('button', { name: /^Book for E2E/ }).click()
const done = o.getByText(/^Booked BK-/)
await done.waitFor()
const bookingCode = (await done.innerText()).match(/BK-[A-Z0-9]+/)[0]
ok(true, `booked ${bookingCode}`)

// the member sees it, with what is still to pay
const cust = await context({ email: 'cust@e2e.test' })
const mine = await (await cust.ctx.request.get(`${API}/api/me/bookings`)).json()
const b = (mine.bookings ?? mine).find((x) => x.code === bookingCode)
ok(b && b.status === 'confirmed' && !b.paidAt && !b.canTicket && !b.canChange, 'member: confirmed, not paid, no ticket or change yet')
await cust.page.goto(`${WEB}/bookings/${b.id}`)
await cust.page.getByText('Not paid yet: please pay at the counter when you come.').waitFor()
ok(await cust.page.getByText('To change a booking that is not paid yet, please contact the club.').isVisible(), 'member: told to contact the club to change it')
await cust.page.screenshot({ path: `${shots}/staffbook-customer.png`, fullPage: true })
ok(true, 'member page says to pay at the counter')

// on the day the counter takes the money
await o.goto(`${WEB}/admin/today?date=${b.items[0].date}`)
await o.getByRole('button', { name: /E2E/ }).first().click()
const sheet = o.getByRole('dialog')
await sheet.getByText(/Not paid yet: take/).waitFor()
ok(await sheet.getByText('Not paid', { exact: true }).isVisible(), 'counter: badge says not paid')
await o.screenshot({ path: `${shots}/staffbook-counter.png` })
await sheet.getByRole('button', { name: 'Cash' }).click()
await sheet.getByText(/Not paid yet: take/).waitFor({ state: 'detached' })
ok(await sheet.getByText('Receipt', { exact: false }).first().isVisible(), 'paid: receipt number shown')

const staff = async (opts) => {
  const x = await context({ ...opts, email: 'office@e2e.test' })
  await post(x.ctx, '/api/me/2fa/verify', { code: recoveryCodes.pop() })
  return x
}
const big = await staff({ zoom: 2 })
await big.page.goto(`${WEB}/admin/bookings/new`)
await big.page.getByLabel('Find the member').fill('cust@e2e.test')
await big.page.getByRole('button', { name: /^E2E/ }).click()
await big.page.getByRole('button', { name: /14:00–15:00/ }).first().click().catch(() => {})
ok((await overflow(big.page)) <= 0, '200 % text: no sideways overflow')
await big.page.screenshot({ path: `${shots}/staffbook-big.png`, fullPage: true })
const th = await staff({ locale: 'th' })
await th.page.goto(`${WEB}/admin/bookings/new`)
await th.page.getByRole('heading', { name: 'จองให้สมาชิก' }).waitFor()
await th.page.screenshot({ path: `${shots}/staffbook-th.png`, fullPage: true })
ok(true, 'Thai page renders')

await browser.close()
