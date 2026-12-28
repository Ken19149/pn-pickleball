import './setup.ts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

// Needs pg_dump / pg_restore (in the API image; locally see docs/SETUP.md).
let tools = true
try {
  execFileSync('pg_dump', ['--version'], { stdio: 'ignore' })
} catch {
  tools = false
}
const dir = mkdtempSync(join(process.env.BACKUP_TEST_DIR ?? tmpdir(), 'pnpb-backups-'))
process.env.BACKUP_DIR = dir

const { prisma } = await import('../src/db.ts')
const { app } = await import('../src/app.ts')
after(() => prisma.$disconnect())

const origin = process.env.PUBLIC_WEB_URL ?? 'http://localhost:5173'
const json = { 'content-type': 'application/json', origin }
async function login(email: string, role: string, stepUp = true) {
  await app.request('/api/auth/sign-up/email', { method: 'POST', headers: json, body: JSON.stringify({ name: role, email, password: 'Password123!' }) })
  const u = await prisma.user.update({ where: { email }, data: { role, emailVerified: true } })
  const r = await app.request('/api/auth/sign-in/email', { method: 'POST', headers: json, body: JSON.stringify({ email, password: 'Password123!' }) })
  if (role !== 'operator' && role !== 'customer') {
    await prisma.twoFactor.create({ data: { userId: u.id, secretEnc: 'x', recoveryCodes: [], enabledAt: new Date() } })
    await prisma.session.updateMany({ where: { userId: u.id }, data: { twoFactorVerifiedAt: stepUp ? new Date() : new Date(Date.now() - 3_600_000) } })
  }
  return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
}
const admin = await login('admin@example.com', 'admin')
const staleAdmin = await login('admin2@example.com', 'admin', false)
const office = await login('office@example.com', 'office')
const req = (path: string, cookie: string, init: RequestInit = {}) => app.request(`/api/admin${path}`, { ...init, headers: { ...json, cookie, ...init.headers } })
const restore = (name: string, cookie = admin, confirm = 'dev') => req(`/backups/${name}/restore`, cookie, { method: 'POST', body: JSON.stringify({ confirm }) })
const mkUser = (id: string) => prisma.user.create({ data: { id, name: id, email: `${id}@example.com`, role: 'customer' } })
const exists = async (id: string) => !!(await prisma.user.findUnique({ where: { id } }))

test('admin only', { skip: !tools && 'pg_dump not installed' }, async () => {
  assert.equal((await req('/backups', office)).status, 403)
  const r = await req('/backups', admin)
  assert.equal(r.status, 200)
  assert.equal(((await r.json()) as { env: string }).env, 'dev')
})

test('back up now, download, restore puts the old data back (and drops what a later version added)', { skip: !tools && 'pg_dump not installed' }, async () => {
  await mkUser('before')
  const made = await req('/backups', admin, { method: 'POST' })
  assert.equal(made.status, 200)
  const { name } = (await made.json()) as { name: string }
  assert.match(name, /^dev-manual-\d{8}-\d{6}\.dump$/)
  const list = (await (await req('/backups', admin)).json()) as { backups: { name: string; kind: string }[] }
  assert.deepEqual(list.backups.map((b) => [b.name, b.kind]), [[name, 'manual']])

  // download: fresh 2FA code needed; only our own file names
  assert.equal((await req(`/backups/${name}/download`, staleAdmin)).status, 403)
  assert.equal((await req(`/backups/${encodeURIComponent('../../etc/passwd')}/download`, admin)).status, 404)
  assert.equal((await req('/backups/prod-manual-20261201-000000.dump/download', admin)).status, 404)
  const dl = await req(`/backups/${name}/download`, admin)
  assert.equal(dl.status, 200)
  const bytes = Buffer.from(await dl.arrayBuffer())
  assert.equal(bytes.subarray(0, 5).toString(), 'PGDMP')
  assert.equal(bytes.length, readFileSync(join(dir, name)).length)

  // after the backup: a new member, and a table a later version added (with a link to Booking)
  await mkUser('after')
  await prisma.$executeRawUnsafe(`CREATE TABLE "Later" (id int PRIMARY KEY, "bookingId" text REFERENCES "Booking"(id))`)

  assert.equal((await restore(name, admin, 'prod')).status, 400) // wrong environment name
  assert.equal((await restore(name, staleAdmin)).status, 403)
  const r = await restore(name)
  assert.equal(r.status, 200, await r.clone().text())
  const { safety } = (await r.json()) as { safety: string }
  assert.match(safety, /^dev-pre-restore-/)
  assert.ok(await exists('before'))
  assert.ok(!(await exists('after')))
  assert.equal((await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int n FROM information_schema.tables WHERE table_name = 'Later'`))[0]!.n, 0)
  const log = await prisma.auditLog.findFirst({ where: { action: 'backup.restore' } })
  assert.equal((log?.after as { by?: string }).by, 'admin@example.com')
  // the safety backup holds the state before the restore
  assert.ok(readdirSync(dir).includes(safety))
  assert.equal((await restore(safety)).status, 200)
  assert.ok(await exists('after'))
})

test('a damaged file: nothing changes', { skip: !tools && 'pg_dump not installed' }, async () => {
  await mkUser('kept')
  writeFileSync(join(dir, 'dev-manual-20260101-000000.dump'), 'PGDMP not really a dump')
  const r = await restore('dev-manual-20260101-000000.dump')
  assert.equal(r.status, 500)
  assert.equal(((await r.json()) as { error: { code: string } }).error.code, 'RESTORE_FAILED')
  assert.ok(await exists('kept'))
  assert.ok(await exists('before'))
})
