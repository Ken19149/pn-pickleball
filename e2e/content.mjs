// Browser check: office edits a UI text and the Rules page; visitors see the changes.
// Needs the dev API (3000), vite (5173), the dev database and Playwright.
// User office@e2e.test (office, no 2FA yet), password Password123!, must exist.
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
await post(office.ctx, '/api/me/2fa/enable', { code: totp(setup.secret) })
const o = office.page

// ---------------------------------------------------------------- texts
await o.goto(`${WEB}/admin/texts`)
await o.getByRole('heading', { name: 'Texts' }).waitFor()
await o.getByLabel('Search texts').fill('Club information')
await o.getByText('page.footerNav').waitFor()
await o.getByLabel('Search texts').fill('page.rules')
await o.getByRole('button', { name: 'Edit page.rules' }).click()
await o.getByLabel('English').fill('House rules')
await o.screenshot({ path: `${shots}/text-edit.png`, fullPage: true })
await o.getByRole('button', { name: 'Save' }).click()
await o.getByText('House rules', { exact: true }).first().waitFor()
await o.goto(`${WEB}/`)
await o.getByRole('contentinfo').getByRole('link', { name: 'House rules' }).waitFor()
ok(true, 'changed text shows in the footer')
const visitor = await context()
await visitor.page.goto(`${WEB}/`)
await visitor.page.getByRole('contentinfo').getByRole('link', { name: 'House rules' }).waitFor()
ok(true, 'a new visitor gets the changed text too')

await o.goto(`${WEB}/admin/texts`)
await o.getByLabel('Search texts').fill('admin.bookings.count')
await o.getByRole('button', { name: 'Edit admin.bookings.count' }).click()
await o.getByLabel('English').fill('{x} bookings')
ok(await o.getByText('The system does not know {x}.', { exact: false }).isVisible(), 'unknown placeholder is flagged')
ok(await o.getByText('This text no longer has {n}.', { exact: false }).isVisible(), 'dropped placeholder is flagged')
await o.getByRole('button', { name: 'Save' }).click()
await o.getByText('Please check what you entered', { exact: false }).or(o.getByRole('alert')).first().waitFor()
await o.getByRole('button', { name: 'Cancel' }).click()
await o.getByLabel('Search texts').fill('')
await o.getByRole('button', { name: 'Changed' }).click()
await o.getByText('1 texts').waitFor()
await o.getByRole('button', { name: 'Edit page.rules' }).click()
await o.getByRole('button', { name: 'Back to the original' }).click()
await o.getByText('0 texts').waitFor()
ok(true, 'reset to the original text')

// ---------------------------------------------------------------- pages
await o.goto(`${WEB}/admin/pages?page=rules&lang=th`)
await o.getByText('This is the draft that came with the system', { exact: false }).waitFor()
await o.getByLabel('Title').fill('กติกาสโมสร')
const body = o.getByRole('textbox', { name: 'Content' })
await body.fill('เวลาเปิด\nทุกวัน 07:00–22:00\n\nเปลี่ยนเวลาได้ถึง {changeHoursBefore} ชั่วโมงก่อนเล่น\n\n[อันตราย](javascript:alert(1)) [แผนที่](https://maps.google.com)')
await body.press('Control+Home')
await o.getByRole('button', { name: 'Heading' }).click()
await o.getByRole('tab', { name: 'Preview' }).click()
const preview = o.locator('form')
await preview.getByRole('heading', { name: 'เวลาเปิด' }).waitFor()
ok(await preview.getByText(/เปลี่ยนเวลาได้ถึง \d+ ชั่วโมงก่อนเล่น/).isVisible(), 'preview fills in the booking settings')
await o.screenshot({ path: `${shots}/page-preview.png`, fullPage: true })
await o.getByRole('button', { name: 'Save' }).click()
await o.getByText('Saved by E2E Office', { exact: false }).waitFor()

const th = await context({ locale: 'th' })
await th.page.goto(`${WEB}/rules`)
await th.page.getByRole('heading', { name: 'กติกาสโมสร' }).waitFor()
ok(await th.page.getByRole('heading', { name: 'เวลาเปิด' }).isVisible(), 'visitors see the saved page')
ok((await th.page.getByRole('link', { name: 'อันตราย' }).count()) === 0 && (await th.page.locator('article p', { hasText: 'อันตราย' }).innerText()) === 'อันตราย แผนที่', 'a javascript: link is shown as plain text, nothing left over')
ok((await th.page.getByRole('link', { name: 'แผนที่' }).getAttribute('href')) === 'https://maps.google.com', 'normal links work')
ok((await overflow(th.page)) <= 0, 'rules page: no sideways overflow')
await th.page.screenshot({ path: `${shots}/rules-th.png`, fullPage: true })
const en = await context({ locale: 'en', zoom: 2 })
await en.page.goto(`${WEB}/rules`)
await en.page.getByText('This page is not translated yet: shown in ไทย.').waitFor()
ok((await overflow(en.page)) <= 0, '200 % text: rules page has no sideways overflow')
await en.page.screenshot({ path: `${shots}/rules-en-big.png`, fullPage: true })
await en.page.goto(`${WEB}/privacy`)
await en.page.getByRole('heading', { name: 'Privacy policy' }).waitFor()
ok(true, 'privacy draft shows in English')

await o.getByRole('button', { name: 'Back to the system draft' }).click()
await o.getByText('Back to the system draft.').waitFor()
await th.page.reload()
await th.page.getByRole('heading', { name: 'กติกาและข้อตกลง' }).waitFor()
ok(true, 'reset brings back the draft')

await browser.close()
