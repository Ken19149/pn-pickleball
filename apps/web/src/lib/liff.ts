import type { PublicConfig } from '@pnpb/shared'
import { authClient } from './auth-client.ts'
import { refreshMe } from './queries.ts'

/**
 * Inside the LINE app (opened from the rich menu), sign the user in automatically:
 * LIFF gives us a LINE ID token, which the API verifies with LINE.
 * Outside LINE nothing happens (normal "Login with LINE" button is used instead).
 */
export async function liffAutoLogin(config: PublicConfig, alreadySignedIn: boolean, onBusy: (busy: boolean) => void = () => {}): Promise<void> {
  const liffId = config.line.liffId
  if (!liffId || !config.line.enabled || alreadySignedIn) return
  const inLine = /Line\//i.test(navigator.userAgent) || new URLSearchParams(location.search).has('liff.state')
  if (!inLine) return
  onBusy(true)
  const { default: liff } = await import('@line/liff')
  await liff.init({ liffId })
  if (!liff.isLoggedIn()) {
    liff.login({ redirectUri: location.href })
    return
  }
  const token = liff.getIDToken()
  if (!token) return
  const res = await authClient.signIn.social({ provider: 'line', idToken: { token } })
  if (!res.error) await refreshMe()
}

/** The page a LIFF link points to (?liff.state=/bookings/…), if it is a path on this site. */
export function liffStatePath(): string | null {
  const state = new URLSearchParams(location.search).get('liff.state')
  if (!state) return null
  const path = state.startsWith('/') ? state : `/${state}`
  return /^\/(?![/\\])/.test(path) ? path : null
}
