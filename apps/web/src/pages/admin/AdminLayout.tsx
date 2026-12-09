import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router'
import type { Permission, TextKey } from '@pnpb/shared'
import { useI18n } from '../../lib/i18n.tsx'
import { useMe } from '../../lib/queries.ts'
import { LanguageSwitcher, StagingBanner } from '../../components/Layout.tsx'
import { StepUpProvider } from '../../components/StepUp.tsx'
import { cx } from '../../components/ui.tsx'

const NAV: { to: string; label: TextKey; perm: Permission }[] = [
  { to: '/admin/users', label: 'admin.nav.users', perm: 'customer.view' },
  { to: '/admin/audit', label: 'admin.nav.audit', perm: 'audit.view' },
  { to: '/admin/integrations', label: 'admin.nav.integrations', perm: 'integrations.manage' },
]

/** Staff area. Mobile: horizontally scrollable tabs (work with large text). Desktop: sidebar. */
export function AdminLayout() {
  const { t } = useI18n()
  const { data: me, isLoading } = useMe()
  const loc = useLocation()
  if (isLoading) return null
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />
  if (!me.isStaff) return <Navigate to="/" replace />
  if ((me.twoFactor.required && !me.twoFactor.enabled) || (me.twoFactor.enabled && !me.twoFactor.verified)) {
    return <Navigate to={`/staff/security?next=${encodeURIComponent(loc.pathname)}`} replace />
  }
  const items = NAV.filter((n) => me.permissions.includes(n.perm))

  return (
    <StepUpProvider>
      <div className="flex min-h-dvh flex-col bg-gray-100 text-gray-900">
        <StagingBanner />
        <header className="bg-brand-900 text-white">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <Link to="/admin" className="flex items-center gap-2 text-lg font-bold">
              <img src="/favicon.svg" alt="" className="size-8" />
              {t('admin.title')}
            </Link>
            <LanguageSwitcher dark />
          </div>
          <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:hidden" aria-label={t('admin.title')}>
            {items.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                className={({ isActive }) => cx('shrink-0 rounded-full px-4 py-2 font-medium', isActive ? 'bg-white text-brand-900' : 'text-white')}
              >
                {t(n.label)}
              </NavLink>
            ))}
          </nav>
        </header>
        <div className="flex flex-1">
          <aside className="hidden w-60 shrink-0 flex-col border-r-2 border-gray-300 bg-white md:flex">
            <nav className="flex flex-col gap-1 p-3">
              {items.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  className={({ isActive }) => cx('rounded-xl px-4 py-3 font-medium', isActive ? 'bg-brand-700 text-white' : 'hover:bg-gray-100')}
                >
                  {t(n.label)}
                </NavLink>
              ))}
            </nav>
            {/* Links that leave the staff area are kept apart at the bottom (Holbaek round 1). */}
            <div className="mt-auto flex flex-col gap-1 border-t-2 border-gray-200 p-3 text-gray-800">
              <Link to="/profile" className="rounded-xl px-4 py-2 hover:bg-gray-100">{t('profile.title')} · {me.name}</Link>
              <Link to="/" className="rounded-xl px-4 py-2 hover:bg-gray-100">← {t('admin.backToSite')}</Link>
            </div>
          </aside>
          <main className="min-w-0 flex-1 px-4 py-5 md:px-8">
            <Outlet />
            <div className="mt-10 flex flex-wrap gap-4 border-t-2 border-gray-300 pt-4 md:hidden">
              <Link to="/profile" className="font-medium text-brand-700 underline underline-offset-4">{t('profile.title')}</Link>
              <Link to="/" className="font-medium text-brand-700 underline underline-offset-4">← {t('admin.backToSite')}</Link>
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
  return <Navigate to={me.permissions.includes('customer.view') ? '/admin/users' : '/profile'} replace />
}
