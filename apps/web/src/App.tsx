import { useEffect, useState } from 'react'
import { LOCALES, LOCALE_LABELS } from '@pnpb/shared'
import { environment, getHealth, type Health } from './lib/api.ts'
import { useI18n } from './lib/i18n.tsx'

type ApiState = { kind: 'checking' } | { kind: 'ok'; health: Health } | { kind: 'down' }

export function App() {
  const { t, locale, setLocale } = useI18n()
  const [api, setApi] = useState<ApiState>({ kind: 'checking' })

  useEffect(() => {
    const ctrl = new AbortController()
    getHealth(ctrl.signal)
      .then((health) => setApi(health.status === 'ok' ? { kind: 'ok', health } : { kind: 'down' }))
      .catch(() => !ctrl.signal.aborted && setApi({ kind: 'down' }))
    return () => ctrl.abort()
  }, [])

  return (
    <div className="min-h-dvh bg-brand-900 text-white flex flex-col">
      {environment !== 'prod' && (
        <div className="bg-orange-500 text-black text-center text-sm font-semibold px-3 py-1.5">
          {t('env.staging')}
        </div>
      )}

      <header className="flex items-center justify-between gap-3 px-4 py-3">
        <span className="font-bold text-lg">{t('app.name')}</span>
        <nav className="flex gap-1.5" aria-label="Language">
          {LOCALES.map((l) => (
            <button
              key={l}
              onClick={() => setLocale(l)}
              aria-pressed={l === locale}
              className={`rounded-full px-3 py-1.5 text-sm border-2 ${
                l === locale ? 'bg-ball text-brand-900 border-ball font-bold' : 'border-white/60'
              }`}
            >
              {LOCALE_LABELS[l]}
            </button>
          ))}
        </nav>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center text-center gap-6 px-6 py-10">
        <img src="/favicon.svg" alt="" className="size-24" />
        <h1 className="text-3xl font-bold leading-tight">{t('app.name')}</h1>
        <p className="text-lg text-white/90 max-w-md">{t('home.tagline')}</p>
        <p className="rounded-2xl bg-white/10 px-5 py-4 text-base max-w-md">{t('home.comingSoon')}</p>
      </main>

      <footer className="px-4 py-4 text-center text-sm text-white/80" role="status">
        {api.kind === 'checking' && t('status.api.checking')}
        {api.kind === 'ok' && (
          <span>
            ● {t('status.api.ok')} <span className="text-white/50">· {api.health.version}</span>
          </span>
        )}
        {api.kind === 'down' && <span className="text-orange-300">{t('status.api.down')}</span>}
      </footer>
    </div>
  )
}
