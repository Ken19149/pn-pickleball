import { URLS, environmentForHost } from '@pnpb/shared'

export const environment = environmentForHost(window.location.hostname)

/** API base URL: VITE_API_URL overrides (local dev), otherwise derived from our hostname. */
export const API_URL: string = import.meta.env.VITE_API_URL ?? URLS[environment].api

export type Health = { status: 'ok' | 'degraded'; env: string; version: string; db: boolean }

export async function getHealth(signal?: AbortSignal): Promise<Health> {
  const res = await fetch(`${API_URL}/health`, { signal, credentials: 'include' })
  if (!res.ok && res.status !== 503) throw new Error(`HTTP ${res.status}`)
  return res.json()
}
