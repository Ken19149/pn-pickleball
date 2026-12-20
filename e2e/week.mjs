// Browser check: the week view shows how full each hour is, and tapping an hour opens that day.
// Needs the dev API (3000), vite (5173), the dev database and Playwright.
// Users office@e2e.test (office, no 2FA yet) and cust@e2e.test (customer) must exist.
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


// Next week's Tuesday: two courts at 10:00, one at 11:00, to be paid at the counter.
const bkk = (d = new Date()) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10)
const add = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10)
const today = bkk()
const monday = add(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7))
const nextMon = add(monday, 7), tue = add(nextMon, 1)

const office = await context({ email: 'office@e2e.test' })
const setup = await post(office.ctx, '/api/me/2fa/setup')
const { recoveryCodes } = await post(office.ctx, '/api/me/2fa/enable', { code: totp(setup.secret) })
const users = await (await office.ctx.request.get(`${API}/api/admin/users?q=cust@e2e.test`)).json()
const cust = users.users[0]
await post(office.ctx, '/api/admin/schedule/bookings', {
  userId: cust.id, payment: 'later',
  slots: [{ courtId: 1, date: tue, minute: 600 }, { courtId: 2, date: tue, minute: 600 }, { courtId: 1, date: tue, minute: 660 }],
})

await post(office.ctx, '/api/admin/schedule/bookings', {
  userId: cust.id, payment: 'cash', slots: [1, 2, 3].map((courtId) => ({ courtId, date: tue, minute: 1080 })),
})
await post(office.ctx, '/api/admin/schedule/blocks', { courtId: 2, date: add(tue, 1), startMinute: 420, endMinute: 540, reason: 'e2e net' })
const o = office.page
await o.goto(`${WEB}/admin/today`)
await o.getByRole('link', { name: 'Week', exact: true }).click()
await o.waitForURL(new RegExp(`/admin/week\\?from=${monday}`))
await o.getByRole('link', { name: /courts booked/ }).first().waitFor()
await o.screenshot({ path: `${shots}/week-now.png`, fullPage: true })
ok((await o.getByRole('columnheader').nth(1).textContent()).startsWith('Mon'), 'this week starts on Monday')
await o.getByRole('button', { name: 'Next week' }).click()
await o.waitForURL(new RegExp(`from=${nextMon}`))
const cell = o.getByRole('link', { name: /10:00–11:00: 2 of 3 courts booked/ })
await cell.waitFor()
ok(await cell.count() === 1, 'Tuesday 10:00 shows 2 of 3 courts booked')
ok(await o.getByRole('link', { name: /11:00–12:00: 1 of 3 courts booked/ }).count() === 1, 'Tuesday 11:00 shows 1 of 3')
ok(await o.getByText('6 of 45 court hours booked (13%)').isVisible(), 'day by day: Tuesday 6 of 45')
ok(await o.getByRole('link', { name: /18:00–19:00: 3 of 3 courts booked/ }).count() === 1, 'Tuesday 18:00 full')
ok(await o.getByRole('link', { name: /07:00–08:00: 0 of 3 courts booked 1 blocked/ }).count() === 1, 'Wednesday 07:00: one court blocked')
ok(await o.getByText('0 of 43 court hours booked (0%)').isVisible(), 'day by day: blocked hours left out')
ok(await o.getByText('Not paid: 1').isVisible(), 'day by day: one booking not paid yet')
ok((await overflow(o)) <= 0, 'phone: no sideways overflow of the page')
await o.screenshot({ path: `${shots}/week.png`, fullPage: true })
await cell.click()
await o.waitForURL(new RegExp(`/admin/today\\?date=${tue}`))
ok(await o.getByRole('button', { name: /10:00–11:00 E2E/ }).first().waitFor().then(() => true, () => false), 'tapping the hour opens that day with the booking')
await o.getByRole('button', { name: 'Previous day' }).waitFor()

const staff = async (opts) => {
  const x = await context({ ...opts, email: 'office@e2e.test' })
  await post(x.ctx, '/api/me/2fa/verify', { code: recoveryCodes.pop() })
  return x
}
const big = await staff({ zoom: 2 })
await big.page.goto(`${WEB}/admin/week?from=${nextMon}`)
await big.page.getByRole('link', { name: /10:00–11:00: 2 of 3/ }).waitFor()
ok((await overflow(big.page)) <= 0, '200 % text: no sideways overflow of the page')
await big.page.screenshot({ path: `${shots}/week-big.png`, fullPage: true })
const th = await staff({ locale: 'th' })
await th.page.goto(`${WEB}/admin/week?from=${nextMon}`)
await th.page.getByText('รายวัน').waitFor()
await th.page.screenshot({ path: `${shots}/week-th.png`, fullPage: true })
ok(true, 'Thai page renders')
const desk = await browser.newContext({ viewport: { width: 1280, height: 900 } })
await desk.request.post(`${API}/api/auth/sign-in/email`, { headers: { origin: WEB }, data: { email: 'office@e2e.test', password: 'Password123!' } })
await desk.request.post(`${API}/api/me/2fa/verify`, { headers: { origin: WEB }, data: { code: recoveryCodes.pop() } })
await desk.addInitScript(() => localStorage.setItem('locale', 'en'))
const dp = await desk.newPage()
await dp.goto(`${WEB}/admin/week?from=${nextMon}`)
await dp.getByRole('link', { name: /10:00–11:00: 2 of 3/ }).waitFor()
await dp.screenshot({ path: `${shots}/week-desk.png`, fullPage: true })
await dp.goto(`${WEB}/admin/week?from=${add(monday, -7)}`)
await dp.getByRole('link', { name: /courts booked/ }).first().waitFor()
await dp.screenshot({ path: `${shots}/week-past.png` })

await browser.close()
