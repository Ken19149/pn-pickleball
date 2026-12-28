import { useEffect, useState, type ReactNode } from 'react'
import { Link, Outlet, useNavigate } from 'react-router'
import { LOCALES, type Locale } from '@pnpb/shared'
import { environment } from '../lib/api.ts'
import { useI18n } from '../lib/i18n.tsx'
import { liffAutoLogin, liffStatePath } from '../lib/liff.ts'
import { refreshMe, useMe, usePublicConfig } from '../lib/queries.ts'
import { AccountMenu } from './AccountMenu.tsx'
import { cx } from './ui.tsx'
import { ArrowRight } from 'lucide-react'
import { LanguageMenu, LanguageSwitcher } from './Language.tsx'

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

/** Inside LINE: log in automatically. Returns true while that is happening. */
function useLiff(): boolean {
  const { data: config } = usePublicConfig()
  const { data: me, isSuccess } = useMe()
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()
  useEffect(() => {
    // A link from a LINE message (liff.line.me/<id>/bookings/…) arrives as ?liff.state=/bookings/….
    // liff.init() would follow it, but a signed-in user never runs it, so follow it here.
    const path = me ? liffStatePath() : null
    if (path) navigate(path, { replace: true })
  }, [me, navigate])
  useEffect(() => {
    if (config && isSuccess)
      liffAutoLogin(config, !!me, setBusy)
        .catch((e) => console.warn('LIFF login failed', e))
        .finally(() => setBusy(false))
  }, [config, isSuccess, me])
  return busy
}

function LiffOverlay() {
  const { t } = useI18n()
  return (
    <div role="status" className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-brand-950/90 text-white">
      <img src="/brand/logo-192.webp" alt="" className="size-24 animate-pulse" />
      <p className="font-display text-xl font-bold">{t('liff.loggingIn')}</p>
    </div>
  )
}

export function StagingBanner() {
  const { t } = useI18n()
  if (environment === 'prod') return null
  return <div className="bg-orange-500 px-3 py-1.5 text-center text-sm font-semibold text-black print:hidden">{t('env.staging')}</div>
}

/** Customer-facing shell: dark header, content on light background. */
export function Layout() {
  const { t } = useI18n()
  const { data: me } = useMe()
  useLocaleFromProfile()
  const liffBusy = useLiff()
  return (
    <div className="flex min-h-dvh flex-col bg-brand-50 text-gray-900">
      {liffBusy && <LiffOverlay />}
      <StagingBanner />
      <header className="brand-header text-white print:hidden">
        {/* Phone: one slim row, brand left, language + account right (language moves into the account menu once logged in). */}
        <div className="@container flex items-center gap-2 px-3 py-2 sm:hidden">
          <Link to="/" aria-label="PN Pickleball Club" className="mr-auto flex min-w-0 items-center gap-2">
            <img src="/brand/pn-132.webp" alt="" width={296} height={132} className="h-9 w-auto shrink-0" />
            <span className={cx('hidden font-display text-[0.95rem] font-bold leading-[1.05]', me ? '@min-[15.5rem]:block' : '@min-[20rem]:block')}>
              Pickleball<br />Club
            </span>
          </Link>
          {!me && <LanguageMenu />}
          <AccountMenu />
        </div>
        {/* Wider: languages left, name centred, account right. */}
        <div className="mx-auto hidden max-w-3xl grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 py-3 sm:grid">
          <div className="justify-self-start">
            <LanguageSwitcher dark />
          </div>
          <Link to="/" className="flex items-center justify-center gap-x-2 text-center font-display text-xl font-bold">
            <img src="/brand/pn-132.webp" alt="PN" width={296} height={132} className="h-10 w-auto" />
            <span>Pickleball Club</span>
          </Link>
          <div className="justify-self-end">
            <AccountMenu />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
        <Outlet />
      </main>
      <footer className="border-t-4 border-lime bg-brand-950 text-white/85 print:hidden">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-4 py-4 text-sm">
          <span>© PN Pickleball Club</span>
          <nav className="flex flex-wrap gap-x-4 gap-y-1" aria-label={t('page.footerNav')}>
            <Link to="/rules" className="underline underline-offset-4 hover:text-white">{t('page.rules')}</Link>
            <Link to="/privacy" className="underline underline-offset-4 hover:text-white">{t('page.privacy')}</Link>
            <Link to="/terms" className="underline underline-offset-4 hover:text-white">{t('page.terms')}</Link>
          </nav>
          {me?.isStaff && (
            <Link to="/admin" className="font-semibold text-lime underline underline-offset-4">
              {t('nav.staff')} <ArrowRight className="inline size-4" aria-hidden />
            </Link>
          )}
        </div>
      </footer>
    </div>
  )
}

export function Centered({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-md">{children}</div>
}
