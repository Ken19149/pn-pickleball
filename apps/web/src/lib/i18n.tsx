import { createContext, use, useCallback, useEffect, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { DEFAULT_LOCALE, addDays, fmtMinute, isLocale, text, type Locale, type TextKey, type TextOverrides } from '@pnpb/shared'
import { api } from './api.ts'

// Texts shipped with the code, with the ones staff changed (Staff area → Texts) on top.
// The last copy is kept on the device so a page does not flash the old text while loading.
const CACHE = 'text-overrides'
function cached(): TextOverrides {
  try {
    return (JSON.parse(localStorage.getItem(CACHE) ?? 'null') as { overrides?: TextOverrides } | null)?.overrides ?? {}
  } catch {
    return {}
  }
}
export const TEXTS_QUERY = ['texts'] as const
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
  const { data } = useQuery({
    queryKey: TEXTS_QUERY,
    queryFn: async () => {
      const r = await api<{ version: string; overrides: TextOverrides }>('/api/public/texts')
      localStorage.setItem(CACHE, JSON.stringify(r))
      return r.overrides
    },
    initialData: cached,
    initialDataUpdatedAt: 0, // fetch fresh texts once on start
    staleTime: 5 * 60_000,
  })
  const t: T = useCallback((key, vars) => text(locale, key, vars, data), [locale, data])
  return <Ctx value={{ locale, setLocale, t, chosen }}>{children}</Ctx>
}

export function useI18n() {
  const ctx = use(Ctx)
  if (!ctx) throw new Error('useI18n outside I18nProvider')
  return ctx
}

/** Date/time in Bangkok time, formatted for the current language. */
export function useFormat() {
  const { locale, t } = useI18n()
  const tag = locale === 'th' ? 'th-TH' : locale === 'zh' ? 'zh-CN' : 'en-GB'
  /** 'YYYY-MM-DD' (a Bangkok date) → localized text. */
  const date = (ymd: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
    new Date(`${ymd}T12:00:00Z`).toLocaleDateString(tag, { timeZone: 'UTC', ...opts })
  return {
    tag,
    dateTime: (iso: string) =>
      new Date(iso).toLocaleString(tag, { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' }),
    date,
    /** 0 = Sunday */
    weekday: (d: number, style: 'short' | 'long' = 'short') => date(addDays('2026-12-06', d), { weekday: style }),
    baht: (n: number) => t('common.baht', { amount: n.toLocaleString(tag) }),
    time: fmtMinute,
    range: (a: number, b: number) => `${fmtMinute(a)}–${fmtMinute(b)}`,
  }
}
