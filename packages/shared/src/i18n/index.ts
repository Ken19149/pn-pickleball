import { th } from './th.ts'
import { en } from './en.ts'
import { zh } from './zh.ts'

export const LOCALES = ['th', 'en', 'zh'] as const
export type Locale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: Locale = 'th'
export const isLocale = (s: unknown): s is Locale => LOCALES.includes(s as Locale)

export type TextKey = keyof typeof th
export type Texts = Record<TextKey, string>

/**
 * Default texts shipped with the code. Admins can override any key per locale
 * from the admin page (stored in the database); these are the fallback.
 * Thai is the reference language: every key must exist in th.ts.
 */
export const DEFAULT_TEXTS: Record<Locale, Partial<Texts>> = { th, en, zh }

export const LOCALE_LABELS: Record<Locale, string> = { th: 'ไทย', en: 'EN', zh: '中文' }

/** Missing translations fall back to English, then Thai. */
const FALLBACK: Locale[] = ['en', 'th']

export function interpolate(s: string, vars?: Record<string, string | number>) {
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s
}

export function text(
  locale: Locale,
  key: TextKey,
  vars?: Record<string, string | number>,
  overrides?: Partial<Record<Locale, Partial<Texts>>>,
): string {
  for (const l of [locale, ...FALLBACK]) {
    const v = overrides?.[l]?.[key] ?? DEFAULT_TEXTS[l][key]
    if (v != null) return interpolate(v, vars)
  }
  return key
}

/** Text overrides from the database, per language (only the keys that were changed). */
export type TextOverrides = Partial<Record<Locale, Partial<Texts>>>

/** `{name}` placeholders in a text. */
export const placeholdersOf = (s: string) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))]

/** Placeholders a translation may use: the ones in any shipped language of that key. */
export function allowedPlaceholders(key: TextKey): string[] {
  return [...new Set(LOCALES.flatMap((l) => placeholdersOf(DEFAULT_TEXTS[l][key] ?? '')))]
}

/** Admin "Texts" row after edits. */
export type AdminTextOverride = { locale: Locale; key: TextKey; value: string; updatedAt: string; updatedBy: string | null }
