import './setup.ts'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

// R2 with a bucket lock rule (docs/SETUP.md): recent objects cannot be deleted. A tiny
// stand-in for R2 answers deletes of locked keys the way R2 does.
const store = new Map<string, Buffer>()
const locked = new Set<string>()
const server = createServer((req, res) => {
  const url = new URL(req.url!, 'http://x')
  const [, , ...rest] = url.pathname.split('/')
  const key = rest.map(decodeURIComponent).join('/')
  const chunks: Buffer[] = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    if (req.method === 'PUT') {
      store.set(key, Buffer.concat(chunks))
      return res.writeHead(200).end()
    }
    if (req.method === 'DELETE') {
      if (locked.has(key)) {
        return res.writeHead(403, { 'content-type': 'application/xml' }).end('<?xml version="1.0"?><Error><Code>ObjectLockedByBucketPolicy</Code><Message>The object is locked by the bucket policy.</Message></Error>')
      }
      store.delete(key)
      return res.writeHead(204).end()
    }
    if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
      const prefix = url.searchParams.get('prefix') ?? ''
      const items = [...store].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.length}</Size><LastModified>2026-12-01T00:00:00.000Z</LastModified></Contents>`)
      return res.writeHead(200, { 'content-type': 'application/xml' }).end(`<ListBucketResult><IsTruncated>false</IsTruncated>${items.join('')}</ListBucketResult>`)
    }
    res.writeHead(400).end()
  })
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const { port } = server.address() as { port: number }
process.env.R2_ENDPOINT = `http://127.0.0.1:${port}`
process.env.BACKUP_DIR = mkdtempSync(join(process.env.BACKUP_TEST_DIR ?? tmpdir(), 'pnpb-lock-'))

const { prisma } = await import('../src/db.ts')
const { setSetting } = await import('../src/lib/settings.ts')
const { syncOffsite, testOffsite } = await import('../src/backup.ts')
after(async () => {
  await prisma.$disconnect()
  server.close()
})

await setSetting('r2.accountId', 'test-account', null)
await setSetting('r2.bucket', 'locked', null)
await setSetting('r2.accessKeyId', 'testkey', null)
await setSetting('r2.secretAccessKey', 'testsecret', null)

test('Test connection passes when the bucket lock keeps the test file', async () => {
  const real = Set.prototype.has
  // every connection-test file is locked
  locked.has = function (k: string) { return k.includes('connection-test-') || real.call(this, k) }
  try {
    const r = await testOffsite()
    assert.equal(r.ok, true, r.message)
    assert.match(r.message, /bucket lock keeps it/)
    assert.equal([...store.keys()].filter((k) => k.includes('connection-test-')).length, 1)
  } finally {
    locked.has = real
  }
})

test('old backups still locked stay in R2 without an error; the rest are removed, test files tidied', async () => {
  const night = (d: string) => `dev/dev-scheduled-${d}-030000.dump`
  for (let d = 1; d <= 20; d++) store.set(night(`202611${String(d).padStart(2, '0')}`), Buffer.from('x'))
  store.set(night('20261201'), Buffer.from('x'))
  store.set(night('20261202'), Buffer.from('x'))
  locked.add(night('20261102'))
  locked.add(night('20261103'))
  const r = await syncOffsite()
  // Retention would drop 2–7 Nov (see offsite.test.ts); 2 and 3 Nov are still locked
  assert.deepEqual(r?.removed.sort(), ['04', '05', '06', '07'].map((d) => `dev-scheduled-202611${d}-030000.dump`))
  assert.ok(store.has(night('20261102')) && store.has(night('20261103')))
  // the test file from before is no longer locked here: removed
  assert.equal([...store.keys()].filter((k) => k.includes('connection-test-')).length, 0)
  // a later run, after the lock ended
  locked.clear()
  const r2 = await syncOffsite()
  assert.deepEqual(r2?.removed.sort(), ['02', '03'].map((d) => `dev-scheduled-202611${d}-030000.dump`))
})
