/** Client info from Cloudflare headers (requests arrive through the Cloudflare Tunnel). */
export function requestInfo(headers: Headers | undefined | null) {
  const h = headers ?? new Headers()
  const ip = h.get('cf-connecting-ip') ?? h.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null
  const country = h.get('cf-ipcountry')
  return {
    ip,
    userAgent: h.get('user-agent'),
    country: country && country !== 'XX' ? country : null,
    // Requires Cloudflare "Add visitor location headers" managed transform.
    city: h.get('cf-ipcity') ? decodeURIComponent(h.get('cf-ipcity')!) : null,
  }
}
