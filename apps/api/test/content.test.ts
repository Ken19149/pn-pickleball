import './setup.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { DEFAULT_BOOKING_RULES, DEFAULT_TEXTS, type PageDto } from '@pnpb/shared'

const { prisma } = await import('../src/db.ts')
const { app } = await import('../src/app.ts')
const { renderMail } = await import('../src/lib/mail.ts')
after(() => prisma.$disconnect())

const origin = process.env.PUBLIC_WEB_URL ?? 'http://localhost:5173'
const json = { 'content-type': 'application/json', origin }
async function login(email: string, role: string) {
  await app.request('/api/auth/sign-up/email', { method: 'POST', headers: json, body: JSON.stringify({ name: role, email, password: 'Password123!' }) })
  const user = await prisma.user.update({ where: { email }, data: { role, emailVerified: true } })
  const r = await app.request('/api/auth/sign-in/email', { method: 'POST', headers: json, body: JSON.stringify({ email, password: 'Password123!' }) })
  const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  if (role === 'office' || role === 'admin') {
    // 2FA is required for office: enrolled, and this session unlocked.
    await prisma.twoFactor.create({ data: { userId: user.id, secretEnc: 'x', recoveryCodes: [], enabledAt: new Date() } })
    await prisma.session.updateMany({ where: { userId: user.id }, data: { twoFactorVerifiedAt: new Date() } })
  }
  return (path: string, method = 'GET', body?: unknown) => app.request(`/api${path}`, { method, headers: { ...json, cookie }, body: body === undefined ? undefined : JSON.stringify(body) })
}
const asOffice = await login('office@example.com', 'office')
const asOp = await login('op@example.com', 'operator')
const anon = (path: string) => app.request(`/api${path}`, { headers: { origin } })

test('texts: office changes one, everyone gets it, emails use it, and it can be reset', async () => {
  const key = 'email.confirmed.subject'
  assert.equal((await asOp('/admin/texts', 'PUT', { locale: 'en', key, value: 'x' })).status, 403)
  assert.equal((await asOffice('/admin/texts', 'PUT', { locale: 'en', key: 'no.such.key', value: 'x' })).status, 404)
  // A placeholder the code never fills would show as it is.
  assert.equal((await asOffice('/admin/texts', 'PUT', { locale: 'en', key, value: 'Booked {cod}' })).status, 400)
  assert.equal((await asOffice('/admin/texts', 'PUT', { locale: 'en', key, value: '  You are booked: {code} ' })).status, 200)

  const pub = (await (await anon('/public/texts')).json()) as { version: string; overrides: Record<string, Record<string, string>> }
  assert.equal(pub.overrides.en?.[key], 'You are booked: {code}')
  assert.equal((await app.request('/api/public/texts', { headers: { origin, 'if-none-match': `"${pub.version}"` } })).status, 304)
  assert.equal(renderMail({ locale: 'en', subjectKey: key, subjectVars: { code: 'BK-1' }, paragraphs: [] }).subject, 'You are booked: BK-1')

  // Saving the shipped text, or nothing, removes the change.
  await asOffice('/admin/texts', 'PUT', { locale: 'en', key, value: DEFAULT_TEXTS.en[key] })
  assert.equal(await prisma.textOverride.count(), 0)
  await asOffice('/admin/texts', 'PUT', { locale: 'zh', key, value: '已预订 {code}' })
  await asOffice('/admin/texts', 'PUT', { locale: 'zh', key, value: null })
  assert.equal(await prisma.textOverride.count(), 0)
  const log = await prisma.auditLog.findMany({ where: { entity: 'text' }, orderBy: { at: 'asc' } })
  assert.deepEqual(log.map((l) => l.action), ['text.update', 'text.reset', 'text.update', 'text.reset'])
})

test('pages: draft until saved, settings filled in, untranslated languages show the saved Thai page', async () => {
  const draft = (await (await anon('/public/pages/rules?locale=en')).json()) as PageDto
  assert.equal(draft.updatedAt, null)
  assert.ok(draft.body.includes(`${DEFAULT_BOOKING_RULES.changeHoursBefore} hours`), 'placeholders are filled from the booking settings')
  assert.ok(!draft.body.includes('{'))
  assert.equal((await anon('/public/pages/nope')).status, 404)

  assert.equal((await asOp('/admin/pages/rules/th', 'PUT', { title: 'x', body: 'y' })).status, 403)
  assert.equal((await asOffice('/admin/pages/rules/th', 'PUT', { title: '', body: 'y' })).status, 400)
  assert.equal((await asOffice('/admin/pages/rules/th', 'PUT', { title: 'กติกา', body: 'เปลี่ยนได้ถึง {changeHoursBefore} ชม.' })).status, 200)

  const th = (await (await anon('/public/pages/rules?locale=th')).json()) as PageDto
  assert.equal(th.body, `เปลี่ยนได้ถึง ${DEFAULT_BOOKING_RULES.changeHoursBefore} ชม.`)
  const en = (await (await anon('/public/pages/rules?locale=en')).json()) as PageDto
  assert.deepEqual([en.shownLocale, en.title], ['th', 'กติกา']) // the club's own text beats the old English draft
  const privacy = (await (await anon('/public/pages/privacy?locale=en')).json()) as PageDto
  assert.equal(privacy.shownLocale, 'en') // other pages untouched

  await asOffice('/admin/pages/rules/en', 'PUT', { title: 'Rules', body: 'Change until {changeHoursBefore} h.' })
  assert.equal(((await (await anon('/public/pages/rules?locale=en')).json()) as PageDto).shownLocale, 'en')
  assert.equal((await asOffice('/admin/pages/rules/th', 'DELETE')).status, 200)
  assert.equal((await asOffice('/admin/pages/rules/en', 'DELETE')).status, 200)
  assert.equal(((await (await anon('/public/pages/rules?locale=en')).json()) as PageDto).updatedAt, null)
  const log = await prisma.auditLog.findMany({ where: { entity: 'page' }, orderBy: { at: 'asc' } })
  assert.deepEqual(log.map((l) => l.action), ['page.update', 'page.update', 'page.reset', 'page.reset'])
})
