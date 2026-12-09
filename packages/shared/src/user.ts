/** LINE accounts without an email get a placeholder address in this domain. */
export const PLACEHOLDER_EMAIL_DOMAIN = 'no-email.invalid'
export const isPlaceholderEmail = (email: string | null | undefined) =>
  !email || email.endsWith(`@${PLACEHOLDER_EMAIL_DOMAIN}`)

/** 123 → "PN-000123" */
export const formatShortId = (n: number) => `PN-${String(n).padStart(6, '0')}`
/** "PN-000123" / "pn123" / "123" → 123 */
export function parseShortId(s: string): number | null {
  const m = /^(?:pn-?)?0*(\d{1,9})$/i.exec(s.trim())
  return m ? Number(m[1]) : null
}

/** Very small user-agent summary for login history ("Chrome · Android", "LINE · iOS"). */
export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua) return '—'
  const browser = /Line\//.test(ua)
    ? 'LINE'
    : /FBAN|FBAV/.test(ua)
      ? 'Facebook'
      : /Edg\//.test(ua)
        ? 'Edge'
        : /SamsungBrowser/.test(ua)
          ? 'Samsung Internet'
          : /Firefox\//.test(ua)
            ? 'Firefox'
            : /Chrome\//.test(ua)
              ? 'Chrome'
              : /Safari\//.test(ua)
                ? 'Safari'
                : 'Browser'
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : ''
  return os ? `${browser} · ${os}` : browser
}
