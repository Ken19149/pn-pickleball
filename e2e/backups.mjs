// Browser check: admin backs up, downloads and restores the database (local dev only: it restores dev).
// Needs the dev API (3000), vite (5173), the dev database and Playwright.
// User admin@e2e.test (admin, no 2FA yet), password Password123!, must exist; the API needs pg_dump.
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
ok((await office.ctx.request.get(`${API}/api/admin/backups`)).status() === 403, 'office cannot see backups')

const admin = await context({ email: 'admin@e2e.test' })
const setup = await post(admin.ctx, '/api/me/2fa/setup')
const { recoveryCodes } = await post(admin.ctx, '/api/me/2fa/enable', { code: totp(setup.secret) })
const a = admin.page
await a.goto(`${WEB}/admin/backups`)
await a.getByRole('heading', { name: 'Backups', exact: true }).waitFor()
const count = async () => Number((await a.getByRole('heading', { name: /^Backups \(\d+\)$/ }).innerText()).match(/\d+/)[0])
const before = await count()
await a.getByRole('button', { name: 'Back up now' }).click()
await a.getByText('Backup made').waitFor()
ok((await count()) === before + 1, 'back up now adds one to the list')
const first = a.getByRole('listitem').first()
ok(await first.getByText('By hand').isVisible(), 'newest is the one made by hand')
await a.screenshot({ path: `${shots}/backups.png`, fullPage: true })
ok((await overflow(a)) <= 0, 'phone: no sideways overflow')

const [dl] = await Promise.all([a.waitForEvent('download'), first.getByRole('button', { name: /^Download/ }).click()])
ok(/^dev-manual-\d{8}-\d{6}\.dump$/.test(dl.suggestedFilename()), `download: ${dl.suggestedFilename()}`)

// restore the backup just made (dev database: loses only the last few seconds)
await first.getByRole('button', { name: /^Restore/ }).click()
const sheet = a.getByRole('dialog')
await sheet.waitFor()
const go = sheet.getByRole('button', { name: 'Restore the data' })
ok(await go.isDisabled(), 'restore stays off until the name is typed')
await sheet.getByLabel('Type dev to confirm').fill('dev')
ok(await go.isEnabled(), 'typing the name turns restore on')
await a.waitForTimeout(300) // the button's colour fade, for the screenshot only
await a.screenshot({ path: `${shots}/backups-restore.png` })
await go.click()
await sheet.getByRole('heading', { name: 'Data restored' }).waitFor({ timeout: 60_000 })
ok(true, 'restored')
await sheet.getByRole('button', { name: 'Reload the page' }).click()
await a.getByRole('heading', { name: 'Backups', exact: true }).waitFor()
ok(await a.getByRole('listitem').first().getByText('Before a restore').isVisible(), 'a safety backup was made first, and the admin is still logged in')

const staff = async (opts) => {
  const x = await context({ ...opts, email: 'admin@e2e.test' })
  await post(x.ctx, '/api/me/2fa/verify', { code: recoveryCodes.pop() })
  return x
}
const big = await staff({ zoom: 2 })
await big.page.goto(`${WEB}/admin/backups`)
await big.page.getByRole('heading', { name: 'Backups', exact: true }).waitFor()
ok((await overflow(big.page)) <= 0, '200 % text: no sideways overflow')
await big.page.screenshot({ path: `${shots}/backups-big.png`, fullPage: true })
const th = await staff({ locale: 'th' })
await th.page.goto(`${WEB}/admin/backups`)
await th.page.getByRole('heading', { name: 'สำรองข้อมูล', exact: true }).waitFor()
await th.page.getByRole('listitem').first().getByRole('button', { name: /^กู้คืน/ }).click()
await th.page.screenshot({ path: `${shots}/backups-th.png`, fullPage: true })
ok(true, 'Thai page renders')

await browser.close()
