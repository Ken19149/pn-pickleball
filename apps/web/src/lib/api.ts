import { URLS, environmentForHost, type ApiErrorCode, type PublicConfig } from '@pnpb/shared'

export const environment = environmentForHost(window.location.hostname)

/** API base URL: VITE_API_URL overrides (local dev), otherwise derived from our hostname. */
export const API_URL: string = import.meta.env.VITE_API_URL ?? URLS[environment].api
/** Where this web app lives (used for links in emails and OAuth return URLs). */
export const WEB_URL = window.location.origin

export class ApiErr extends Error {
  constructor(
    public status: number,
    public code: ApiErrorCode | 'NETWORK' | 'INTERNAL',
    message?: string,
  ) {
    super(message ?? code)
  }
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init
  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, {
      credentials: 'include',
      ...rest,
      headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...rest.headers },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    })
  } catch {
    throw new ApiErr(0, 'NETWORK')
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null
    throw new ApiErr(res.status, (body?.error?.code as ApiErrorCode) ?? 'INTERNAL', body?.error?.message)
  }
  return res.json() as Promise<T>
}

export type Health = { status: 'ok' | 'degraded'; env: string; version: string; db: boolean }
export const getHealth = (signal?: AbortSignal) => api<Health>('/health', { signal })
export const getPublicConfig = () => api<PublicConfig>('/api/public/config')
