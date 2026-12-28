import './setup.ts'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

// Needs an S3-compatible server standing in for R2 (docs/SETUP.md → Local tests), e.g.
// R2_TEST_ENDPOINT=http://127.0.0.1:9100 with key "testkey" / secret "testsecret123".
const endpoint = process.env.R2_TEST_ENDPOINT
const reachable = endpoint ? await fetch(endpoint).then(() => true, () => false) : false
const skip = reachable ? false : 'no S3 test server (R2_TEST_ENDPOINT)'

const dir = mkdtempSync(join(process.env.BACKUP_TEST_DIR ?? tmpdir(), 'pnpb-offsite-'))
process.env.BACKUP_DIR = dir
if (endpoint) process.env.R2_ENDPOINT = endpoint

const { prisma } = await import('../src/db.ts')
const { app } = await import('../src/app.ts')
const { setSetting } = await import('../src/lib/settings.ts')
const { r2Config, r2Fetch, r2List, r2Put } = await import('../src/lib/r2.ts')
const { backupNow, fetchFromOffsite, listBackups, syncOffsite, testOffsite } = await import('../src/backup.ts')
after(() => prisma.$disconnect())

const bucket = `pnpb-test-${Date.now()}`
const old = new Date(Date.now() - 3600_000)
/** A fake backup file (the copy does not care what is inside) */
function file(name: string, body: string, fresh = false) {
  writeFileSync(join(dir, name), body)
  if (!fresh) utimesSync(join(dir, name), old, old)
}
async function configure(secret = 'testsecret123') {
  await setSetting('r2.accountId', 'test-account', null)
  await setSetting('r2.bucket', bucket, null)
  await setSetting('r2.accessKeyId', 'testkey', null)
  await setSetting('r2.secretAccessKey', secret, null)
}
const remoteNames = async () => (await r2List((await r2Config())!, 'dev/')).map((o) => o.key).sort()

test('not set up: nothing is copied, nothing is claimed', { skip }, async () => {
  file('dev-manual-20261201-010000.dump', 'one')
  assert.equal(await syncOffsite(), null)
  const { backups, offsite } = await listBackups()
  assert.equal(offsite.configured, false)
  assert.equal(backups[0]!.offsite, null)
})

test('copies what is missing, skips a dump still being written, re-copies a damaged one', { skip }, async () => {
  await configure()
  await r2Fetch((await r2Config())!, { method: 'PUT' }) // the bucket (made by hand in Cloudflare)
  file('dev-scheduled-20261202-200000.dump', 'two two')
  file('dev-manual-20261221-000000.dump', 'still writing', true)
  file('notes.txt', 'not a backup')

  const r = await syncOffsite()
  assert.deepEqual(r?.copied.sort(), ['dev-manual-20261201-010000.dump', 'dev-scheduled-20261202-200000.dump'])
  assert.deepEqual(await remoteNames(), ['dev/dev-manual-20261201-010000.dump', 'dev/dev-scheduled-20261202-200000.dump'])
  let { backups } = await listBackups()
  assert.equal(backups.find((b) => b.name === 'dev-manual-20261221-000000.dump')!.offsite, false)
  assert.equal(backups.find((b) => b.name === 'dev-manual-20261201-010000.dump')!.offsite, true)

  // nothing new: nothing copied
  assert.deepEqual((await syncOffsite())?.copied, [])
  // a copy that arrived cut short (different size) is sent again
  await r2Put((await r2Config())!, 'dev/dev-manual-20261201-010000.dump', Buffer.from('o'))
  ;({ backups } = await listBackups())
  assert.equal(backups.find((b) => b.name === 'dev-manual-20261201-010000.dump')!.offsite, false)
  assert.deepEqual((await syncOffsite())?.copied, ['dev-manual-20261201-010000.dump'])
})

test('R2 keeps its own nightly retention; a backup lost here can be fetched back', { skip }, async () => {
  const cfg = (await r2Config())!
  // 20 nights in R2 only (deleted on this server long ago)
  for (let d = 1; d <= 20; d++) await r2Put(cfg, `dev/dev-scheduled-202611${String(d).padStart(2, '0')}-200000.dump`, Buffer.from(`night ${d}`))
  const r = await syncOffsite()
  // 14 newest nights (2 Dec, 20–8 Nov) + the newest of each older week (1 Nov): 2–7 Nov go
  assert.deepEqual(r!.removed.sort(), [2, 3, 4, 5, 6, 7].map((d) => `dev-scheduled-2026110${d}-200000.dump`))
  assert.equal((await remoteNames()).filter((k) => k.includes('scheduled')).length, 21 - 6)
  assert.ok((await remoteNames()).includes('dev/dev-manual-20261201-010000.dump'), 'backups by hand are never removed')

  // lost on this server → listed as "only off-site" → fetched back, same bytes
  unlinkSync(join(dir, 'dev-scheduled-20261202-200000.dump'))
  const { backups } = await listBackups()
  const lost = backups.find((b) => b.name === 'dev-scheduled-20261202-200000.dump')!
  assert.deepEqual([lost.local, lost.offsite], [false, true])
  await fetchFromOffsite(lost.name)
  assert.equal(readFileSync(join(dir, lost.name), 'utf8'), 'two two')
  await assert.rejects(fetchFromOffsite('../../etc/passwd'), (e: { code?: string }) => e.code === 'NOT_FOUND')
  await assert.rejects(fetchFromOffsite('dev-manual-20200101-000000.dump'), (e: { code?: string }) => e.code === 'NOT_FOUND')
})

test('connection test: good keys pass and leave nothing behind; a wrong secret is reported', { skip }, async () => {
  const before = await remoteNames()
  const ok = await testOffsite()
  assert.equal(ok.ok, true, ok.message)
  assert.deepEqual(await remoteNames(), before)
  await configure('wrong-secret')
  const bad = await testOffsite()
  assert.equal(bad.ok, false)
  assert.match(bad.message, /SignatureDoesNotMatch|AccessDenied|InvalidAccessKeyId/)
  // with a wrong secret the page says R2 could not be reached, and claims nothing
  const { backups, offsite } = await listBackups()
  assert.ok(offsite.error)
  assert.ok(backups.every((b) => b.local ? b.offsite === null : true))
  await configure()
})

test('HTTP: admin copies now and fetches back; office cannot', { skip }, async () => {
  const origin = process.env.PUBLIC_WEB_URL ?? 'http://localhost:5173'
  const json = { 'content-type': 'application/json', origin }
  const login = async (email: string, role: string) => {
    await app.request('/api/auth/sign-up/email', { method: 'POST', headers: json, body: JSON.stringify({ name: role, email, password: 'Password123!' }) })
    const u = await prisma.user.update({ where: { email }, data: { role, emailVerified: true } })
    const r = await app.request('/api/auth/sign-in/email', { method: 'POST', headers: json, body: JSON.stringify({ email, password: 'Password123!' }) })
    await prisma.twoFactor.create({ data: { userId: u.id, secretEnc: 'x', recoveryCodes: [], enabledAt: new Date() } })
    await prisma.session.updateMany({ where: { userId: u.id }, data: { twoFactorVerifiedAt: new Date() } })
    return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  }
  const admin = await login('admin@example.com', 'admin')
  const office = await login('office@example.com', 'office')
  const req = (path: string, cookie: string, method = 'GET') => app.request(`/api/admin${path}`, { method, headers: { ...json, cookie } })
  utimesSync(join(dir, 'dev-manual-20261221-000000.dump'), old, old) // finished writing
  assert.equal((await req('/backups/offsite/sync', office, 'POST')).status, 403)
  const r = await req('/backups/offsite/sync', admin, 'POST')
  assert.equal(r.status, 200)
  assert.deepEqual(((await r.json()) as { copied: string[] }).copied, ['dev-manual-20261221-000000.dump'])
  assert.ok(await prisma.auditLog.findFirst({ where: { action: 'backup.offsite_sync' } }))
  const page = (await (await req('/backups', admin)).json()) as { offsite: { configured: boolean; lastOkAt: string | null }; backups: { offsite: boolean | null }[] }
  assert.equal(page.offsite.configured, true)
  assert.ok(page.offsite.lastOkAt)
  assert.ok(page.backups.every((b) => b.offsite === true))
  assert.equal((await req('/backups/dev-manual-20200101-000000.dump/fetch', admin, 'POST')).status, 404)
})

test('"Back up now" copies the new backup straight away', { skip: skip || (await hasPgDump() ? false : 'no pg_dump') }, async () => {
  const r = await backupNow()
  assert.equal(r.offsite, 'copied')
  assert.ok((await remoteNames()).includes(`dev/${r.name}`))
})

async function hasPgDump() {
  const { execFileSync } = await import('node:child_process')
  try {
    execFileSync('pg_dump', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
