import { createContext, use, useEffect, useState, type ReactNode } from 'react'
import { DEFAULT_LOCALE, DEFAULT_TEXTS, LOCALES, type Locale, type TextKey } from '@pnpb/shared'

// M1: shipped defaults only. M6 adds admin overrides fetched from the API.
type I18n = { locale: Locale; setLocale: (l: Locale) => void; t: (key: TextKey) => string }
const Ctx = createContext<I18n | null>(null)

function initialLocale(): Locale {
  const saved = localStorage.getItem('locale')
  return LOCALES.includes(saved as Locale) ? (saved as Locale) : DEFAULT_LOCALE
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>(initialLocale)
  useEffect(() => {
    localStorage.setItem('locale', locale)
    document.documentElement.lang = locale
  }, [locale])
  const t = (key: TextKey) => DEFAULT_TEXTS[locale][key] ?? DEFAULT_TEXTS[DEFAULT_LOCALE][key] ?? key
  return <Ctx value={{ locale, setLocale, t }}>{children}</Ctx>
}

export function useI18n() {
  const ctx = use(Ctx)
  if (!ctx) throw new Error('useI18n outside I18nProvider')
  return ctx
}
