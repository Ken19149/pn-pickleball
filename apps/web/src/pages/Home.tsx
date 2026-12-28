import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { getHealth, type Health } from '../lib/api.ts'
import { useI18n } from '../lib/i18n.tsx'
import { useMe } from '../lib/queries.ts'
import { Alert } from '../components/ui.tsx'
import { CalendarCheck, CalendarPlus } from 'lucide-react'
import { BackLink } from '../components/BackLink.tsx'

type ApiState = { kind: 'checking' } | { kind: 'ok'; health: Health } | { kind: 'down' }

export function Home() {
  const { t } = useI18n()
  const { data: me } = useMe()
  const [params] = useSearchParams()
  const [api, setApi] = useState<ApiState>({ kind: 'checking' })

  useEffect(() => {
    const ctrl = new AbortController()
    getHealth(ctrl.signal)
      .then((health) => setApi(health.status === 'ok' ? { kind: 'ok', health } : { kind: 'down' }))
      .catch(() => !ctrl.signal.aborted && setApi({ kind: 'down' }))
    return () => ctrl.abort()
  }, [])

  return (
    <div className="flex flex-col gap-6">
      {params.has('verified') && <Alert kind="success">{t('auth.verified')}</Alert>}
      <section className="overflow-hidden rounded-3xl border-4 border-white bg-brand-900 shadow-lg">
        <picture>
          <source media="(min-width: 640px)" srcSet="/brand/banner-1600.webp" />
          <img src="/brand/banner-800.webp" alt={t('home.bannerAlt')} width={800} height={408} className="block h-auto w-full" />
        </picture>
      </section>
      <div className="text-center">
        <h1 className="text-2xl font-bold text-brand-950 sm:text-3xl">{me ? t('home.hello', { name: me.name }) : t('home.tagline')}</h1>
        {me && <p className="mt-1 text-gray-800">{t('home.tagline')}</p>}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Link to="/book" className="flex min-h-16 items-center justify-center gap-2 rounded-2xl bg-lime px-4 text-center font-display text-xl font-bold text-brand-950 shadow-md">
          <CalendarPlus className="size-6 shrink-0" aria-hidden /> {t('home.book')}
        </Link>
        <Link to="/bookings" className="flex min-h-16 items-center justify-center gap-2 rounded-2xl border-2 border-brand-300 bg-white px-4 text-center font-display text-xl font-bold text-brand-900 shadow-md">
          <CalendarCheck className="size-6 shrink-0" aria-hidden /> {t('home.myBookings')}
        </Link>
      </div>

      <p className="text-center text-sm text-gray-700" role="status">
        {api.kind === 'checking' && t('status.api.checking')}
        {api.kind === 'ok' && (
          <span>
            <span className="text-lime-dark">●</span> {t('status.api.ok')} <span className="text-gray-500">· {api.health.version}</span>
          </span>
        )}
        {api.kind === 'down' && <span className="font-semibold text-red-700">{t('status.api.down')}</span>}
      </p>
    </div>
  )
}

export function ComingSoon() {
  const { t } = useI18n()
  return (
    <div className="rounded-2xl border-2 border-line bg-white p-6 text-center">
      <p className="text-lg">{t('home.comingSoon')}</p>
      <BackLink to="/" className="mt-4">{t('nav.home')}</BackLink>
    </div>
  )
}
