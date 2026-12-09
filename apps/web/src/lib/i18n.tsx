import { createContext, use, useCallback, useEffect, useState, type ReactNode } from 'react'
import { DEFAULT_LOCALE, isLocale, text, type Locale, type TextKey } from '@pnpb/shared'

// Shipped defaults for now; M6 adds admin overrides fetched from the API.
type T = (key: TextKey, vars?: Record<string, string | number>) => string
type I18n = { locale: Locale; setLocale: (l: Locale) => void; t: T; chosen: boolean }
const Ctx = createContext<I18n | null>(null)

export function I18nProvider({ children }: { children: ReactNode }) {
  const saved = localStorage.getItem('locale')
  const [locale, setLocaleState] = useState<Locale>(isLocale(saved) ? saved : DEFAULT_LOCALE)
  const [chosen, setChosen] = useState(isLocale(saved))
  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])
  const setLocale = useCallback((l: Locale) => {
    localStorage.setItem('locale', l)
    setChosen(true)
    setLocaleState(l)
  }, [])
  const t: T = useCallback((key, vars) => text(locale, key, vars), [locale])
  return <Ctx value={{ locale, setLocale, t, chosen }}>{children}</Ctx>
}

export function useI18n() {
  const ctx = use(Ctx)
  if (!ctx) throw new Error('useI18n outside I18nProvider')
  return ctx
}

/** Date/time in Bangkok time, formatted for the current language. */
export function useFormat() {
  const { locale } = useI18n()
  const tag = locale === 'th' ? 'th-TH' : locale === 'zh' ? 'zh-CN' : 'en-GB'
  return {
    dateTime: (iso: string) =>
      new Date(iso).toLocaleString(tag, { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' }),
  }
}
