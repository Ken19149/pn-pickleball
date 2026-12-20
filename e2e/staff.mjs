// Browser check: customer books online, staff checks them in and records / undoes a walk-in.
// Needs the dev API (3000), vite (5173), the dev database and Playwright; run during opening hours.
// Users op@e2e.test (operator) and cust@e2e.test (customer), password Password123!, must exist.
import { chromium } from 'playwright'
const WEB = 'http://localhost:5173', API = 'http://localhost:3000'
const shots = process.env.SHOTS ?? '.'
const browser = await chromium.launch()
const ok = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1 } else console.log('ok  ', m) }
async function as(email, opts) {
  const { locale = 'en', zoom = 1, ...ctxOpts } = opts
  const ctx = await browser.newContext(ctxOpts)
  const r = await ctx.request.post(`${API}/api/auth/sign-in/email`, { headers: { origin: WEB }, data: { email, password: 'Password123!' } })
  if (!r.ok()) throw new Error(`login ${email} ${r.status()}`)
  await ctx.addInitScript(([l, z]) => { localStorage.setItem('locale', l); addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${z * 100}%` }) }, [locale, zoom])
  const page = await ctx.newPage()
  page.setDefaultTimeout(10_000)
  page.on('pageerror', (e) => ok(false, `page error: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text().slice(0, 200)))
  return page
}
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }

// customer: last hour today on court 1, pay with the test QR
const c = await as('cust@e2e.test', phone)
await c.goto(`${WEB}/book`)
await c.getByRole('button', { name: /21:00–22:00/ }).first().click()
await c.getByRole('button', { name: 'Next: payment' }).click()
await c.waitForURL(/\/bookings\//)
await c.getByRole('checkbox').check()
await c.getByRole('button', { name: /with PromptPay/ }).click()
await c.getByRole('button', { name: /test/i }).click()
await c.getByText('Confirmed', { exact: true }).first().waitFor()
await c.screenshot({ path: `${shots}/customer.png` })
ok(await c.getByText('Confirmed').first().isVisible(), 'customer booking confirmed')

const s = await as('op@e2e.test', phone)
await s.goto(`${WEB}/admin/today`)
await s.getByText('Now', { exact: true }).waitFor()
ok((await overflow(s)) <= 0, 'phone: no sideways overflow')
// walk-in: the running hour
await s.locator('tr', { hasText: 'Now' }).getByRole('button', { name: /Free/ }).last().click()
await s.screenshot({ path: `${shots}/grid.png` })
await s.getByRole('button', { name: /^Record walk/ }).click()
const dlg = s.getByRole('dialog')
await dlg.getByRole('button', { name: /received/ }).click()
ok(await dlg.getByText('Choose how they paid first').isVisible(), 'must choose how they paid')
await dlg.getByText('Cash', { exact: true }).click()
ok((await dlg.getByText('Choose how they paid first').count()) === 0, 'message clears once chosen')
await dlg.getByLabel('Name (optional)').fill('Khun Som')
await s.screenshot({ path: `${shots}/walkin.png` })
await dlg.getByRole('button', { name: /received/ }).click()
await s.getByText(/^Recorded BK-/).waitFor()
ok(await s.getByText('Taken at the counter this day').isVisible(), 'counter total shown')
await s.screenshot({ path: `${shots}/after.png`, fullPage: true })
// check in the online customer
await s.getByRole('button', { name: /21:00–22:00 E2E Customer/ }).click()
await s.screenshot({ path: `${shots}/booking.png` })
ok((await dlg.getByRole('button', { name: 'Did not come' }).count()) === 0, 'no "did not come" before the start')
await dlg.getByRole('button', { name: 'Check in' }).click()
await s.getByRole('button', { name: /E2E Customer \(Here\)/ }).waitFor()
ok(true, 'customer checked in')
await s.getByRole('button', { name: /E2E Customer \(Here\)/ }).click()
await dlg.getByRole('button', { name: 'Undo' }).click()
await dlg.getByRole('button', { name: 'Check in' }).waitFor()
await s.keyboard.press('Escape')
ok((await s.getByRole('dialog').count()) === 0, 'undone; Esc closes')
// undo the walk-in
await s.getByRole('button', { name: /Khun Som/ }).first().click()
await dlg.getByRole('button', { name: /^Cancel this walk/ }).click()
await dlg.getByText(/Recorded by mistake/).waitFor()
await s.screenshot({ path: `${shots}/void.png` })
await dlg.getByRole('button', { name: /^Cancel this walk/ }).click()
await s.getByRole('dialog').waitFor({ state: 'detached' })
ok((await s.getByText('Khun Som').count()) === 0 && (await s.getByText('Taken at the counter this day').count()) === 0, 'walk-in undone, till back to zero')

for (const [file, email, opts] of [
  ['th150', 'op@e2e.test', { ...phone, locale: 'th', zoom: 1.5 }],
  ['zh', 'op@e2e.test', { ...phone, locale: 'zh' }],
  ['desktop', 'op@e2e.test', { viewport: { width: 1280, height: 800 }, locale: 'th' }],
]) {
  const p = await as(email, opts)
  await p.goto(`${WEB}/admin/today`)
  await p.locator('table button').first().waitFor()
  await p.locator('table button[aria-pressed]').first().click()
  await p.evaluate(() => document.fonts.ready)
  ok((await overflow(p)) <= 0, `${file}: no sideways overflow`)
  await p.screenshot({ path: `${shots}/${file}.png` })
  await p.locator('div.fixed button').last().click()
  await p.getByRole('dialog').waitFor()
  await p.screenshot({ path: `${shots}/${file}-sheet.png` })
}
await browser.close()
