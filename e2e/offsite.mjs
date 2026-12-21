// Browser check: an admin sets up Cloudflare R2 in Integrations, tests it, and the Backups page
// copies backups off-site and fetches one back. Needs the dev API (3000) started with
// R2_ENDPOINT pointing at a local S3 server (key "testkey" / secret "testsecret123", bucket
// "pnpb-e2e" with one backup dev-manual-20261101-120000.dump only there), vite (5173),
// the dev database, pg_dump and Playwright. User admin@e2e.test (admin, no 2FA yet) must exist.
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


const admin = await context({ email: 'admin@e2e.test' })
const setup = await post(admin.ctx, '/api/me/2fa/setup')
const { recoveryCodes } = await post(admin.ctx, '/api/me/2fa/enable', { code: totp(setup.secret) })
const a = admin.page

// Backups page before R2 is set up: says so, links to Integrations
await a.goto(`${WEB}/admin/backups`)
await a.getByRole('heading', { name: 'Backups', exact: true }).waitFor()
ok(await a.getByText(/Set up Cloudflare R2 in Integrations to copy them off-site/).isVisible(), 'not set up: the page says backups are on this server only')
ok(!(await a.getByRole('button', { name: 'Copy off-site now' }).count()), 'not set up: no copy button')
await a.getByRole('link', { name: 'Set up in Integrations' }).click()

// Integrations: fill in the four values
const card = a.locator('section').filter({ has: a.getByRole('heading', { name: 'Off-site backups (Cloudflare R2)' }) })
await card.waitFor()
for (const [label, value] of [['R2 Account ID', 'e2e-account'], ['R2 bucket name', 'pnpb-e2e'], ['R2 Access Key ID', 'testkey'], ['R2 Secret Access Key', 'testsecret123']]) {
  const form = a.locator('form').filter({ hasText: label })
  await form.getByRole('textbox').or(form.locator('input')).first().fill(value)
  await form.getByRole('button', { name: 'Save' }).click()
  await form.getByText('Saved').waitFor()
}
ok(true, 'four R2 values saved')
await card.getByRole('button', { name: 'Test connection' }).click()
await a.getByText(/R2 accepted the keys/).waitFor({ timeout: 20_000 })
ok(true, 'test connection: R2 accepted the keys')
await card.screenshot({ path: `${shots}/offsite-integrations.png` })

// Backups: copy now, back up now, fetch the one that is only off-site
await a.goto(`${WEB}/admin/backups`)
await a.getByRole('button', { name: 'Copy off-site now' }).click()
await a.getByText(/^(Copied to Cloudflare R2: \d+|Everything is already in Cloudflare R2\.)$/).waitFor({ timeout: 30_000 })
ok(true, 'copy off-site now')
await a.getByRole('button', { name: 'Back up now' }).click()
await a.getByText('Backup made and copied to Cloudflare R2.').waitFor({ timeout: 30_000 })
ok(await a.getByRole('listitem').first().getByText('Copy in R2').isVisible(), 'the new backup is marked as copied to R2')
ok(await a.getByText(/^Last copied to R2:/).isVisible(), 'status card: last copied')
const only = a.getByRole('listitem').filter({ hasText: 'Only in R2' })
await a.getByRole('button', { name: /^Show all/ }).click().catch(() => {})
ok(await only.count() === 1, 'the backup that is only off-site is listed')
ok(!(await only.getByRole('button', { name: /^Restore/ }).count()), 'it cannot be restored before it is on this server')
await a.screenshot({ path: `${shots}/offsite.png`, fullPage: true })
ok((await overflow(a)) <= 0, 'phone: no sideways overflow')
await only.getByRole('button', { name: /^Copy to this server/ }).click()
await a.getByText(/is on this server now/).waitFor({ timeout: 30_000 })
const back = a.getByRole('listitem').filter({ hasText: '1 Nov 2026' })
ok(await back.getByText('Copy in R2').isVisible() && (await back.getByRole('button', { name: /^Restore/ }).count()) === 1, 'fetched back: now on this server, with Restore')

const staff = async (opts) => {
  const x = await context({ ...opts, email: 'admin@e2e.test' })
  await post(x.ctx, '/api/me/2fa/verify', { code: recoveryCodes.pop() })
  return x
}
const big = await staff({ zoom: 2 })
await big.page.goto(`${WEB}/admin/backups`)
await big.page.getByRole('button', { name: 'Copy off-site now' }).waitFor()
ok((await overflow(big.page)) <= 0, '200 % text: no sideways overflow')
await big.page.screenshot({ path: `${shots}/offsite-big.png`, fullPage: true })
const th = await staff({ locale: 'th' })
await th.page.goto(`${WEB}/admin/backups`)
await th.page.getByRole('button', { name: 'คัดลอกไป R2 ตอนนี้' }).waitFor()
await th.page.screenshot({ path: `${shots}/offsite-th.png` })
ok(true, 'Thai page renders')

await browser.close()
