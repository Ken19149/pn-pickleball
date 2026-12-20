import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { logout } from '../../components/AccountMenu.tsx'
import type { Permission, TextKey } from '@pnpb/shared'
import { useI18n } from '../../lib/i18n.tsx'
import { useMe } from '../../lib/queries.ts'
import { StagingBanner } from '../../components/Layout.tsx'
import { LanguageSwitcher } from '../../components/Language.tsx'
import { StepUpProvider } from '../../components/StepUp.tsx'
import { cx } from '../../components/ui.tsx'
import { ArrowLeft } from 'lucide-react'
import { BackLink } from '../../components/BackLink.tsx'

const NAV: { to: string; label: TextKey; perm: Permission; also?: string }[] = [
  { to: '/admin/dashboard', label: 'admin.nav.dashboard', perm: 'reports.view' },
  { to: '/admin/today', label: 'admin.nav.today', perm: 'schedule.view', also: '/admin/week' },
  { to: '/admin/bookings', label: 'admin.nav.bookings', perm: 'booking.manage' },
  { to: '/admin/schedule', label: 'admin.nav.schedule', perm: 'schedule.view' },
  { to: '/admin/pricing', label: 'admin.nav.pricing', perm: 'pricing.manage' },
  { to: '/admin/users', label: 'admin.nav.users', perm: 'customer.view' },
  { to: '/admin/pages', label: 'admin.nav.pages', perm: 'content.manage' },
  { to: '/admin/texts', label: 'admin.nav.texts', perm: 'content.manage' },
  { to: '/admin/audit', label: 'admin.nav.audit', perm: 'audit.view' },
  { to: '/admin/integrations', label: 'admin.nav.integrations', perm: 'integrations.manage' },
  { to: '/admin/backups', label: 'admin.nav.backups', perm: 'backup.manage' },
  { to: '/admin/system', label: 'admin.nav.system', perm: 'system.view' },
]

/** Staff area. Mobile: horizontally scrollable tabs (work with large text). Desktop: sidebar. */
export function AdminLayout() {
  const { t } = useI18n()
  const { data: me, isLoading } = useMe()
  const loc = useLocation()
  const navigate = useNavigate()
  if (isLoading) return null
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />
  if (!me.isStaff) return <Navigate to="/" replace />
  if ((me.twoFactor.required && !me.twoFactor.enabled) || (me.twoFactor.enabled && !me.twoFactor.verified)) {
    return <Navigate to={`/staff/security?next=${encodeURIComponent(loc.pathname)}`} replace />
  }
  const items = NAV.filter((n) => me.permissions.includes(n.perm))

  return (
    <StepUpProvider>
      <div className="flex min-h-dvh flex-col bg-brand-50 text-gray-900">
        <StagingBanner />
        <header className="brand-header text-white">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <Link to="/admin" className="flex items-center gap-2 text-lg font-bold">
              <img src="/brand/logo-96.png" alt="" className="size-10" />
              {t('admin.title')}
            </Link>
            <LanguageSwitcher dark />
          </div>
          <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:hidden" aria-label={t('admin.title')}>
            {items.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                className={({ isActive }) => cx('shrink-0 rounded-full px-4 py-2 font-medium', isActive || loc.pathname === n.also ? 'bg-lime text-brand-950' : 'text-white')}
              >
                {t(n.label)}
              </NavLink>
            ))}
          </nav>
        </header>
        <div className="flex flex-1">
          <aside className="hidden w-60 shrink-0 flex-col border-r-2 border-line bg-white md:flex">
            <nav className="flex flex-col gap-1 p-3">
              {items.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  className={({ isActive }) => cx('rounded-xl px-4 py-3 font-medium', isActive || loc.pathname === n.also ? 'bg-brand-700 text-white' : 'hover:bg-gray-100')}
                >
                  {t(n.label)}
                </NavLink>
              ))}
            </nav>
            {/* Links that leave the staff area are kept apart at the bottom (Holbaek round 1). */}
            <div className="mt-auto flex flex-col gap-1 border-t-2 border-line p-3 text-gray-800">
              <Link to="/profile" className="rounded-xl px-4 py-2 hover:bg-gray-100">{t('profile.title')} · {me.name}</Link>
              <Link to="/" className="flex items-center gap-2 rounded-xl px-4 py-2 hover:bg-gray-100"><ArrowLeft className="size-4" aria-hidden /> {t('admin.backToSite')}</Link>
              <button onClick={() => logout(navigate)} className="rounded-xl px-4 py-2 text-left font-medium text-red-700 hover:bg-red-50">
                {t('nav.logout')}
              </button>
            </div>
          </aside>
          <main className="min-w-0 flex-1 px-4 py-5 md:px-8">
            <Outlet />
            <div className="mt-10 flex flex-wrap gap-4 border-t-2 border-line pt-4 md:hidden">
              <Link to="/profile" className="font-medium text-brand-700 underline underline-offset-4">{t('profile.title')}</Link>
              <BackLink to="/">{t('admin.backToSite')}</BackLink>
              <button onClick={() => logout(navigate)} className="font-medium text-red-700 underline underline-offset-4">{t('nav.logout')}</button>
            </div>
          </main>
        </div>
      </div>
    </StepUpProvider>
  )
}

export function AdminHome() {
  const { data: me } = useMe()
  if (!me) return null
  // Office / admin start on the dashboard; the counter (operator) on the court schedule.
  const to = me.permissions.includes('reports.view') ? '/admin/dashboard' : me.permissions.includes('schedule.view') ? '/admin/today' : '/profile'
  return <Navigate to={to} replace />
}
