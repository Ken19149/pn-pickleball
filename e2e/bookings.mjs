// Browser check: office finds a booking, cancels it with a refund; the customer sees why.
// Needs the dev API (3000), vite (5173), the dev database and Playwright.
// Users cust@e2e.test (customer) and office@e2e.test (office, no 2FA yet), password Password123!, must exist.
import { createHmac } from 'node:crypto'
import { chromium } from 'playwright'
const WEB = 'http://localhost:5173', API = 'http://localhost:3000'
const shots = process.env.SHOTS ?? '.'
const browser = await chromium.launch()
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1 } else console.log('ok  ', m) }
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth)

/** RFC 6238 code from a base32 secret, like an authenticator app. */
function totp(secret, t = Date.now()) {
  const bits = [...secret.replace(/=+$/, '')].map((ch) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(Math.floor(t / 30_000)))
  const h = createHmac('sha1', key).update(msg).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

async function as(email, opts = {}) {
  const { locale = 'en', zoom = 1, ...ctxOpts } = opts
  const ctx = await browser.newContext({ ...phone, ...ctxOpts })
  const r = await ctx.request.post(`${API}/api/auth/sign-in/email`, { headers: { origin: WEB }, data: { email, password: 'Password123!' } })
  if (!r.ok()) throw new Error(`login ${email} ${r.status()}`)
  await ctx.addInitScript(([l, z]) => { localStorage.setItem('locale', l); addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${z * 100}%` }) }, [locale, zoom])
  const page = await ctx.newPage()
  page.setDefaultTimeout(10_000)
  page.on('pageerror', (e) => ok(false, `page error: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text().slice(0, 200)))
  return { ctx, page }
}
const post = async (ctx, path, data = {}) => {
  const r = await ctx.request.post(`${API}${path}`, { headers: { origin: WEB }, data })
  if (!r.ok()) throw new Error(`${path} ${r.status()} ${await r.text()}`)
  return r.json()
}

// customer: tomorrow 10:00 on court 2, paid with the test stand-in
const cust = await as('cust@e2e.test')
const info = await (await cust.ctx.request.get(`${API}/api/public/booking-info`)).json()
const day = new Date(Date.parse(`${info.today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
const held = await post(cust.ctx, '/api/me/bookings', { slots: [{ courtId: 2, date: day, minute: 600 }, { courtId: 2, date: day, minute: 660 }] })
await post(cust.ctx, `/api/me/bookings/${held.id}/pay`)
await post(cust.ctx, `/api/me/bookings/${held.id}/test-pay`)
const paid = held.amountDue
const baht = (n) => `${n.toLocaleString('en-GB')} THB`
ok(paid > 200, `customer booked and paid ${held.code} (${paid} THB)`)

// office: enrol in 2FA (required for office), as a new staff member would
const office = await as('office@e2e.test')
const setup = await post(office.ctx, '/api/me/2fa/setup')
const { recoveryCodes } = await post(office.ctx, '/api/me/2fa/enable', { code: totp(setup.secret) })
/** Another device: unlock with a recovery code (an app code works once per 30 s). */
const staff = async (opts) => {
  const x = await as('office@e2e.test', opts)
  await post(x.ctx, '/api/me/2fa/verify', { code: recoveryCodes.pop() })
  return x
}
const o = office.page
await o.goto(`${WEB}/admin/bookings`)
await o.getByRole('heading', { name: 'Bookings' }).waitFor()
await o.getByText(held.code).first().waitFor()
ok(true, 'booking listed under "Coming up"')
ok((await overflow(o)) <= 0, 'list: no sideways overflow on a phone')
await o.getByLabel('Search bookings').fill('E2E Cust')
await o.getByText(held.code).first().waitFor()
await o.getByLabel('Search bookings').fill('zzz-nobody')
await o.getByText('No bookings found.').waitFor()
await o.getByLabel('Search bookings').fill(held.code)
await o.screenshot({ path: `${shots}/list.png`, fullPage: true })
await o.getByRole('link', { name: new RegExp(held.code) }).click()
await o.getByText(`Can still be given back: ${baht(paid)}`).waitFor()
await o.screenshot({ path: `${shots}/detail.png`, fullPage: true })

await o.getByRole('button', { name: 'Cancel booking' }).click()
const dlg = o.getByRole('dialog')
await dlg.getByLabel('Reason').fill('Court 2 is being resurfaced')
await dlg.getByRole('button', { name: 'Cancel booking' }).click()
ok(await dlg.getByText('Choose how the money goes back (or no refund).').isVisible(), 'must choose refund or no refund')
await dlg.getByText('Back to their PromptPay (Stripe)').click()
ok((await dlg.getByLabel('Amount (THB)').inputValue()) === String(paid), 'amount filled with what was paid')
await dlg.getByLabel('Amount (THB)').fill(String(paid + 100))
await dlg.getByRole('button', { name: 'Cancel booking' }).click()
ok(await dlg.getByLabel('Amount (THB)').evaluate((el) => !el.validity.valid), 'cannot give back more than was paid')
await dlg.getByLabel('Amount (THB)').fill(String(paid - 200))
await o.screenshot({ path: `${shots}/cancel.png` })
await dlg.getByRole('button', { name: 'Cancel booking' }).click()
await o.getByText(/is cancelled\. The courts are free again\./).waitFor()
ok(await o.getByText('Reason: Court 2 is being resurfaced').isVisible(), 'reason shown to staff')
ok(await o.getByText('Can still be given back: 200 THB').isVisible(), 'rest can still be refunded')
await o.getByRole('button', { name: 'Give money back' }).click()
await dlg.getByText('Cash', { exact: true }).click()
await dlg.getByLabel('Amount (THB)').fill('200')
await dlg.getByRole('button', { name: 'Give money back' }).click()
await o.getByText('Refund recorded.').waitFor()
ok((await o.getByRole('button', { name: 'Give money back' }).count()) === 0, 'nothing left to refund')
await o.screenshot({ path: `${shots}/after-cancel.png`, fullPage: true })

// the court is free again; the list shows it under Cancelled
const avail = await (await cust.ctx.request.get(`${API}/api/public/availability?date=${day}`)).json()
ok(avail.slots.find((s) => s.minute === 600).cells.find((c) => c.courtId === 2).state === 'free', 'court free again')
await o.goto(`${WEB}/admin/bookings?view=cancelled`)
await o.getByText(held.code).first().waitFor()
ok(await o.getByText(`Refunded ${baht(paid)}`).first().isVisible(), 'cancelled list shows the refund')

// customer sees why and what came back
const c = cust.page
await c.goto(`${WEB}/bookings/${held.id}`)
await c.getByText('The club cancelled this booking. Reason: Court 2 is being resurfaced').waitFor()
ok(await c.getByText('Money given back').isVisible(), 'customer sees the refunds')
await c.screenshot({ path: `${shots}/customer.png`, fullPage: true })

// large text and Thai
const big = await staff({ zoom: 2 })
await big.page.goto(`${WEB}/admin/bookings/${held.id}`)
await big.page.getByText(held.code).first().waitFor()
ok((await overflow(big.page)) <= 0, '200 % text: detail has no sideways overflow')
await big.page.screenshot({ path: `${shots}/detail-big.png`, fullPage: true })
const th = await staff({ locale: 'th' })
await th.page.goto(`${WEB}/admin/bookings?view=all`)
await th.page.getByRole('heading', { name: 'การจองทั้งหมด' }).waitFor()
await th.page.screenshot({ path: `${shots}/list-th.png`, fullPage: true })
ok(true, 'Thai list renders')

await browser.close()
