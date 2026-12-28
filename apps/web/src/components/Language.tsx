import { LOCALES, LOCALE_LABELS, type Locale } from '@pnpb/shared'
import { Check, Globe } from 'lucide-react'
import { api } from '../lib/api.ts'
import { useDropdown } from '../lib/dropdown.ts'
import { useI18n } from '../lib/i18n.tsx'
import { refreshMe, useMe } from '../lib/queries.ts'
import { cx } from './ui.tsx'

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

const LOCALE_NAMES: Record<Locale, string> = { th: 'ไทย', en: 'English', zh: '中文' }

/** Phone, logged out: one globe button instead of three language buttons. */
export function LanguageMenu() {
  const { t, locale, setLocale } = useI18n()
  const { open, setOpen, ref } = useDropdown()
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`${t('nav.language')}: ${LOCALE_NAMES[locale]}`}
        className="flex size-10 items-center justify-center rounded-full border-2 border-white/40 text-white"
      >
        <Globe className="size-6" aria-hidden />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-2 w-44 overflow-hidden rounded-2xl border-2 border-line bg-white text-gray-900 shadow-xl">
          {LOCALES.map((l) => (
            <button
              key={l}
              role="menuitemradio"
              aria-checked={l === locale}
              lang={l}
              onClick={() => { setLocale(l); setOpen(false) }}
              className="flex w-full items-center justify-between px-4 py-3 text-left font-medium hover:bg-brand-50"
            >
              {LOCALE_NAMES[l]}
              {l === locale && <Check className="size-5 text-lime-dark" strokeWidth={3} aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
