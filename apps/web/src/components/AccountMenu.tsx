import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { ChevronDown, LogOut } from 'lucide-react'
import { authClient } from '../lib/auth-client.ts'
import { Avatar } from './Avatar.tsx'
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
      <Link to="/login" className="flex min-h-10 items-center whitespace-nowrap rounded-full bg-lime px-3.5 font-display font-semibold text-brand-950">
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
        aria-label={me.name}
        className="flex min-h-10 items-center gap-1 rounded-full border-2 border-white/40 py-0.5 pl-0.5 pr-1.5 text-white min-[26rem]:gap-1.5 min-[26rem]:pr-2"
      >
        <Avatar name={me.name} image={me.image} className="size-8 text-sm" />
        <span className="hidden max-w-32 truncate min-[26rem]:inline">{me.name.split(' ')[0]}</span>
        <ChevronDown className="size-4" aria-hidden />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-2 w-60 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border-2 border-line bg-white text-gray-900 shadow-xl">
          <div className="flex items-center gap-3 border-b-2 border-line px-4 py-3">
            <Avatar name={me.name} image={me.image} className="size-11 text-lg" />
            <div className="min-w-0">
              <div className="truncate font-semibold">{me.name}</div>
              <div className="font-mono text-sm text-gray-600">{me.shortId}</div>
            </div>
          </div>
          <Link role="menuitem" to="/profile" className={item}>{t('profile.title')}</Link>
          <Link role="menuitem" to="/bookings" className={item}>{t('home.myBookings')}</Link>
          <Link role="menuitem" to="/tickets" className={item}>{t('tickets.title')}</Link>
          {me.isStaff && <Link role="menuitem" to="/admin" className={item}>{t('nav.staff')}</Link>}
          <button role="menuitem" onClick={() => logout(navigate)} className={`${item} flex items-center gap-2 border-t-2 border-line text-red-700`}>
            <LogOut className="size-5" aria-hidden /> {t('nav.logout')}
          </button>
        </div>
      )}
    </div>
  )
}
