import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { authClient } from '../lib/auth-client.ts'
import { useI18n } from '../lib/i18n.tsx'
import { queryClient, useMe } from '../lib/queries.ts'

export async function logout(navigate: (to: string) => void) {
  await authClient.signOut()
  queryClient.clear()
  navigate('/')
}

/** Header account button: opens a small menu with My account / Staff area / Log out. */
export function AccountMenu() {
  const { t } = useI18n()
  const { data: me } = useMe()
  const navigate = useNavigate()
  const loc = useLocation()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => setOpen(false), [loc.pathname])
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  if (!me) {
    return (
      <Link to="/login" className="flex min-h-10 items-center rounded-full bg-lime px-4 font-display font-semibold text-brand-950">
        {t('nav.login')}
      </Link>
    )
  }
  const item = 'block w-full px-4 py-3 text-left font-medium hover:bg-brand-50'
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex min-h-10 items-center gap-1.5 rounded-full border-2 border-white/80 px-3 text-white"
      >
        <span aria-hidden>👤</span>
        <span className="max-w-32 truncate">{me.name.split(' ')[0]}</span>
        <span aria-hidden className="text-xs">▾</span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-2 w-60 overflow-hidden rounded-2xl border-2 border-brand-100 bg-white text-gray-900 shadow-xl">
          <div className="border-b-2 border-gray-100 px-4 py-3">
            <div className="truncate font-semibold">{me.name}</div>
            <div className="font-mono text-sm text-gray-600">{me.shortId}</div>
          </div>
          <Link role="menuitem" to="/profile" className={item}>{t('profile.title')}</Link>
          <Link role="menuitem" to="/bookings" className={item}>{t('home.myBookings')}</Link>
          {me.isStaff && <Link role="menuitem" to="/admin" className={item}>{t('nav.staff')}</Link>}
          <button role="menuitem" onClick={() => logout(navigate)} className={`${item} border-t-2 border-gray-100 text-red-700`}>
            {t('nav.logout')}
          </button>
        </div>
      )}
    </div>
  )
}
