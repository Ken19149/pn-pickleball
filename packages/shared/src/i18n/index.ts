import { th } from './th.ts'
import { en } from './en.ts'
import { zh } from './zh.ts'

export const LOCALES = ['th', 'en', 'zh'] as const
export type Locale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: Locale = 'th'

export type TextKey = keyof typeof th
export type Texts = Record<TextKey, string>

/**
 * Default texts shipped with the code. Admins can override any key per locale
 * from the admin page (stored in the database); these are the fallback.
 * Thai is the reference language: every key must exist in th.ts.
 */
export const DEFAULT_TEXTS: Record<Locale, Partial<Texts>> = { th, en, zh }

export const LOCALE_LABELS: Record<Locale, string> = { th: 'ไทย', en: 'EN', zh: '中文' }
