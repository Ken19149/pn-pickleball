import { useEffect, type ReactNode } from 'react'
import { Link, NavLink, Outlet } from 'react-router'
import { LOCALES, LOCALE_LABELS, type Locale } from '@pnpb/shared'
import { api, environment } from '../lib/api.ts'
import { useI18n } from '../lib/i18n.tsx'
import { liffAutoLogin } from '../lib/liff.ts'
import { refreshMe, useMe, usePublicConfig } from '../lib/queries.ts'
import { cx } from './ui.tsx'

export function LanguageSwitcher({ dark = false }: { dark?: boolean }) {
  const { locale, setLocale } = useI18n()
  const { data: me } = useMe()
  const change = (l: Locale) => {
    setLocale(l)
    if (me) api('/api/me', { method: 'PATCH', json: { locale: l } }).then(refreshMe, () => {})
  }
  return (
    <div className="flex gap-1.5" role="group" aria-label="Language">
      {LOCALES.map((l) => (
        <button
          key={l}
          onClick={() => change(l)}
          aria-pressed={l === locale}
          className={cx(
            'min-h-10 rounded-full border-2 px-3 text-sm',
            l === locale
              ? 'border-ball bg-ball font-bold text-brand-900'
              : dark
                ? 'border-white/70 text-white'
                : 'border-gray-500 text-gray-900',
          )}
        >
          {LOCALE_LABELS[l]}
        </button>
      ))}
    </div>
  )
}

function useLocaleFromProfile() {
  const { data: me } = useMe()
  const { chosen, setLocale, locale } = useI18n()
  useEffect(() => {
    // First visit on this device: use the language saved in the profile.
    if (me && !chosen && me.locale !== locale && (LOCALES as readonly string[]).includes(me.locale)) {
      setLocale(me.locale as Locale)
    }
  }, [me, chosen, locale, setLocale])
}

function useLiff() {
  const { data: config } = usePublicConfig()
  const { data: me, isSuccess } = useMe()
  useEffect(() => {
    if (config && isSuccess) liffAutoLogin(config, !!me).catch((e) => console.warn('LIFF login failed', e))
  }, [config, isSuccess, me])
}

export function StagingBanner() {
  const { t } = useI18n()
  if (environment === 'prod') return null
  return <div className="bg-orange-500 px-3 py-1.5 text-center text-sm font-semibold text-black">{t('env.staging')}</div>
}

/** Customer-facing shell: dark header, content on light background. */
export function Layout() {
  const { t } = useI18n()
  const { data: me } = useMe()
  useLocaleFromProfile()
  useLiff()
  return (
    <div className="flex min-h-dvh flex-col bg-gray-50 text-gray-900">
      <StagingBanner />
      <header className="bg-brand-900 text-white">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3">
          <Link to="/" className="flex items-center gap-2 text-lg font-bold">
            <img src="/favicon.svg" alt="" className="size-8" />
            {t('app.name')}
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <LanguageSwitcher dark />
            {me ? (
              <NavLink to="/profile" className="min-h-10 rounded-full border-2 border-white/70 px-3 py-1.5 text-sm">
                {me.name.split(' ')[0]}
              </NavLink>
            ) : (
              <NavLink to="/login" className="min-h-10 rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-brand-900">
                {t('nav.login')}
              </NavLink>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
        <Outlet />
      </main>
      {me?.isStaff && (
        <div className="border-t-2 border-gray-300 bg-white">
          <div className="mx-auto max-w-3xl px-4 py-3">
            <Link to="/admin" className="font-semibold text-brand-700 underline underline-offset-4">
              {t('nav.staff')} →
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}

export function Centered({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-md">{children}</div>
}
