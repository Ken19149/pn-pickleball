// Browser check: the club closes a court; office turns a paid booking into a ticket (no refund),
// the customer sees the ticket. Phone, English and Thai, 200 % text.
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


// customer: tomorrow 10:00–12:00 on court 3, paid with the test stand-in
const cust = await as('cust@e2e.test')
const info = await (await cust.ctx.request.get(`${API}/api/public/booking-info`)).json()
const day = new Date(Date.parse(`${info.today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
const held = await post(cust.ctx, '/api/me/bookings', { slots: [{ courtId: 3, date: day, minute: 600 }, { courtId: 3, date: day, minute: 660 }] })
await post(cust.ctx, `/api/me/bookings/${held.id}/pay`)
await post(cust.ctx, `/api/me/bookings/${held.id}/test-pay`)
ok(true, `customer booked and paid ${held.code} (${held.amountDue} THB)`)

const office = await as('office@e2e.test')
const setup = await post(office.ctx, '/api/me/2fa/setup')
const { recoveryCodes } = await post(office.ctx, '/api/me/2fa/enable', { code: totp(setup.secret) })
const staff = async (opts) => {
  const x = await as('office@e2e.test', opts)
  await post(x.ctx, '/api/me/2fa/verify', { code: recoveryCodes.pop() })
  return x
}

// Thai, 200 % text: the button and the sheet fit
const th = await staff({ locale: 'th', zoom: 2 })
await th.page.goto(`${WEB}/admin/bookings/${held.id}`)
const thBtn = th.page.getByRole('button', { name: 'เปลี่ยนเป็นตั๋ว' })
await thBtn.waitFor()
ok(true, 'Thai: "เปลี่ยนเป็นตั๋ว" button shown')
await thBtn.click()
await th.page.getByRole('heading', { name: 'เปลี่ยนการจองนี้เป็นตั๋ว?' }).waitFor()
ok(await th.page.getByText('ไม่มีการคืนเงิน').isVisible(), 'Thai sheet says no money goes back')
ok((await overflow(th.page)) <= 1, 'Thai 200 %: no sideways overflow')
await th.page.screenshot({ path: `${shots}/ticket-sheet-th-200.png`, fullPage: true })

// English, normal text: do it
const en = await staff()
await en.page.goto(`${WEB}/admin/bookings/${held.id}`)
await en.page.getByRole('button', { name: 'Turn into ticket' }).click()
ok(await en.page.getByText('ticket for 2 h worth').isVisible(), 'sheet shows hours and value')
await en.page.screenshot({ path: `${shots}/ticket-sheet-en.png`, fullPage: true })
// the reason is required
await en.page.getByRole('dialog').getByRole('button', { name: 'Turn into ticket' }).click()
ok(await en.page.getByRole('heading', { name: 'Turn this booking into a ticket?' }).isVisible(), 'empty reason: sheet stays open')
await en.page.getByLabel('Reason').fill('Court 3 closed for resurfacing')
await en.page.getByRole('dialog').getByRole('button', { name: 'Turn into ticket' }).click()
await en.page.getByText(/is now ticket TK-/).first().waitFor()
const done = await en.page.getByText(/is now ticket TK-/).first().innerText()
const tk = done.match(/TK-[A-Z0-9]{5}/)?.[0]
ok(!!tk, `done message names the ticket (${tk})`)
ok(await en.page.getByText(/Turned into ticket TK-.* by E2E Office/).isVisible(), 'booking page says who turned it into a ticket')
ok(await en.page.getByText('Court 3 closed for resurfacing').first().isVisible(), 'reason shown')
ok((await en.page.getByRole('button', { name: 'Turn into ticket' }).count()) === 0, 'button gone afterwards')
await en.page.screenshot({ path: `${shots}/ticket-done-en.png`, fullPage: true })

// the courts are free again, the customer has the ticket, nothing was refunded
const mine = await (await cust.ctx.request.get(`${API}/api/me/tickets`)).json()
const t = mine.find((x) => x.code === tk)
ok(t && t.hours === 2 && t.value === held.amountDue && t.status === 'active', `customer owns ${tk}: 2 h, ${held.amountDue} THB`)
const detail = await (await en.ctx.request.get(`${API}/api/admin/bookings/${held.id}`)).json()
ok(detail.booking.status === 'ticket' && detail.refunds.length === 0, 'booking is "ticket", no refund made')
await cust.page.goto(`${WEB}/tickets`)
await cust.page.getByText(tk).first().waitFor()
ok(true, 'customer sees the ticket under My tickets')
await cust.page.screenshot({ path: `${shots}/ticket-customer.png`, fullPage: true })

await browser.close()
