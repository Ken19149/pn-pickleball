import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { getHealth, type Health } from '../lib/api.ts'
import { useI18n } from '../lib/i18n.tsx'
import { useMe } from '../lib/queries.ts'
import { Alert } from '../components/ui.tsx'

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
      <section className="rounded-3xl bg-brand-900 px-6 py-8 text-center text-white">
        <img src="/favicon.svg" alt="" className="mx-auto mb-4 size-20" />
        <h1 className="text-3xl font-bold">{me ? t('home.hello', { name: me.name }) : t('app.name')}</h1>
        <p className="mt-2 text-lg text-white/90">{t('home.tagline')}</p>
      </section>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Link to="/book" className="flex min-h-16 items-center justify-center rounded-2xl bg-brand-700 px-4 text-center text-lg font-bold text-white">
          {t('home.book')}
        </Link>
        <Link to="/bookings" className="flex min-h-16 items-center justify-center rounded-2xl border-2 border-brand-700 bg-white px-4 text-center text-lg font-bold text-brand-900">
          {t('home.myBookings')}
        </Link>
      </div>

      <p className="text-center text-sm text-gray-700" role="status">
        {api.kind === 'checking' && t('status.api.checking')}
        {api.kind === 'ok' && (
          <span>
            ● {t('status.api.ok')} <span className="text-gray-500">· {api.health.version}</span>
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
    <div className="rounded-2xl border-2 border-gray-300 bg-white p-6 text-center">
      <p className="text-lg">{t('home.comingSoon')}</p>
      <Link to="/" className="mt-4 inline-block font-semibold text-brand-700 underline underline-offset-4">
        ← {t('nav.home')}
      </Link>
    </div>
  )
}
