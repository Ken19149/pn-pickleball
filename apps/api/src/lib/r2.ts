/**
 * Cloudflare R2 through its S3-compatible API: just the five calls off-site backups need,
 * signed with AWS Signature V4 (no SDK). Keys come from Admin → Integrations.
 * R2_ENDPOINT (env) points at another S3 server, for local tests only.
 */
import { createHash, createHmac } from 'node:crypto'
import { getSetting } from './settings.ts'

export type R2Config = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string }
export type R2Object = { key: string; size: number; lastModified: string }

export class R2Error extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message)
  }
}

/** R2 refused because a bucket lock rule still protects the object (deleting it can wait). */
export const isLocked = (err: unknown) => err instanceof R2Error && err.code.startsWith('ObjectLocked')

/** null when R2 is not set up (any of the four settings missing). */
export async function r2Config(): Promise<R2Config | null> {
  const [accountId, bucket, accessKeyId, secretAccessKey] = await Promise.all([
    getSetting('r2.accountId'),
    getSetting('r2.bucket'),
    getSetting('r2.accessKeyId'),
    getSetting('r2.secretAccessKey'),
  ])
  if (!accountId?.trim() || !bucket?.trim() || !accessKeyId?.trim() || !secretAccessKey?.trim()) return null
  const endpoint = process.env.R2_ENDPOINT || `https://${accountId.trim()}.r2.cloudflarestorage.com`
  return { endpoint: endpoint.replace(/\/+$/, ''), bucket: bucket.trim(), accessKeyId: accessKeyId.trim(), secretAccessKey: secretAccessKey.trim() }
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest()
/** RFC 3986 encoding, as SigV4 wants it */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

type Req = { method: 'GET' | 'PUT' | 'DELETE' | 'HEAD'; key?: string; query?: Record<string, string>; body?: Buffer; timeoutMs?: number }

/** Sign and send one request (path-style URL: endpoint/bucket/key). */
export async function r2Fetch(cfg: R2Config, { method, key, query = {}, body, timeoutMs = 30_000 }: Req, now = new Date()) {
  const path = `/${enc(cfg.bucket)}${key ? `/${key.split('/').map(enc).join('/')}` : ''}`
  const qs = Object.keys(query)
    .sort()
    .map((k) => `${enc(k)}=${enc(query[k]!)}`)
    .join('&')
  const url = new URL(`${cfg.endpoint}${path}${qs ? `?${qs}` : ''}`)
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '') // YYYYMMDDTHHMMSSZ
  const day = amzDate.slice(0, 8)
  const region = 'auto'
  const payloadHash = sha256(body ?? '')
  const headers: Record<string, string> = { host: url.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate }
  const signed = Object.keys(headers).sort()
  const canonical = [method, path, qs, signed.map((h) => `${h}:${headers[h]}\n`).join(''), signed.join(';'), payloadHash].join('\n')
  const scope = `${day}/${region}/s3/aws4_request`
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n')
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${cfg.secretAccessKey}`, day), region), 's3'), 'aws4_request')
  const signature = createHmac('sha256', kSigning).update(toSign).digest('hex')
  const { host: _host, ...sendHeaders } = headers // fetch sets Host itself, from the URL
  const res = await fetch(url, {
    method,
    headers: { ...sendHeaders, authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${signature}` },
    body: body ? new Uint8Array(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok && !(method === 'DELETE' && res.status === 404)) {
    const text = method === 'HEAD' ? '' : await res.text().catch(() => '')
    const code = /<Code>([^<]*)<\/Code>/.exec(text)?.[1] ?? `HTTP ${res.status}`
    const msg = /<Message>([^<]*)<\/Message>/.exec(text)?.[1] ?? res.statusText
    throw new R2Error(res.status, code, `R2 ${method} ${key ?? cfg.bucket}: ${code}${msg ? ` — ${msg}` : ''}`)
  }
  return res
}

const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

/** Every object under a prefix (ListObjectsV2, all pages). */
export async function r2List(cfg: R2Config, prefix: string): Promise<R2Object[]> {
  const out: R2Object[] = []
  let token: string | undefined
  do {
    const res = await r2Fetch(cfg, { method: 'GET', query: { 'list-type': '2', prefix, ...(token ? { 'continuation-token': token } : {}) } })
    const xml = await res.text()
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const part = m[1]!
      const key = /<Key>([^<]*)<\/Key>/.exec(part)?.[1]
      if (!key) continue
      out.push({ key: unxml(key), size: Number(/<Size>(\d+)<\/Size>/.exec(part)?.[1] ?? 0), lastModified: /<LastModified>([^<]*)<\/LastModified>/.exec(part)?.[1] ?? '' })
    }
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? unxml(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1] ?? '') || undefined : undefined
  } while (token)
  return out
}

/** Upload in one PUT. The SHA-256 is signed, so R2 refuses a file that arrives damaged. */
export const r2Put = (cfg: R2Config, key: string, body: Buffer) => r2Fetch(cfg, { method: 'PUT', key, body, timeoutMs: 15 * 60_000 })
export const r2Get = (cfg: R2Config, key: string) => r2Fetch(cfg, { method: 'GET', key, timeoutMs: 15 * 60_000 })
export const r2Delete = (cfg: R2Config, key: string) => r2Fetch(cfg, { method: 'DELETE', key })
