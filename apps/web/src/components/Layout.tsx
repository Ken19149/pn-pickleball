import { useEffect, useState, type ReactNode } from 'react'
import { Link, Outlet, useNavigate } from 'react-router'
import { LOCALES, LOCALE_LABELS, type Locale } from '@pnpb/shared'
import { api, environment } from '../lib/api.ts'
import { useI18n } from '../lib/i18n.tsx'
import { liffAutoLogin, liffStatePath } from '../lib/liff.ts'
import { refreshMe, useMe, usePublicConfig } from '../lib/queries.ts'
import { AccountMenu } from './AccountMenu.tsx'
import { cx } from './ui.tsx'
import { ArrowRight } from 'lucide-react'

export function LanguageSwitcher({ dark = false }: { dark?: boolean }) {
  const { locale, setLocale } = useI18n()
  const { data: me } = useMe()
  const change = (l: Locale) => {
    setLocale(l)
    if (me) api('/api/me', { method: 'PATCH', json: { locale: l } }).then(refreshMe, () => {})
  }
  return (
    <div
      role="group"
      aria-label="Language"
      className={cx('inline-flex rounded-full border-2 p-0.5', dark ? 'border-white/35 bg-white/5' : 'border-brand-300 bg-white')}
    >
      {LOCALES.map((l) => (
        <button
          key={l}
          onClick={() => change(l)}
          aria-pressed={l === locale}
          className={cx(
            'min-h-10 min-w-10 rounded-full px-2 text-sm',
            l === locale ? 'bg-lime font-bold text-brand-950' : dark ? 'text-white' : 'text-gray-900',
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
        {/* Phone: languages left, account right, name centred below. Wider: one row. */}
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-1.5 gap-y-2 px-3 pb-3 pt-2.5 min-[26rem]:px-4 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:py-3">
          <div className="sm:justify-self-start">
            <LanguageSwitcher dark />
          </div>
          <div className="ml-auto sm:order-last sm:ml-0 sm:justify-self-end">
            <AccountMenu />
          </div>
          <Link to="/" className="flex w-full flex-wrap items-center justify-center gap-x-2 text-center font-display text-xl font-bold sm:w-auto">
            <img src="/brand/pn-132.webp" alt="PN" width={296} height={132} className="h-10 w-auto" />
            <span>Pickleball Club</span>
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
        <Outlet />
      </main>
      <footer className="border-t-4 border-lime bg-brand-950 text-white/85 print:hidden">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-4 py-4 text-sm">
          <span>© PN Pickleball Club</span>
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
