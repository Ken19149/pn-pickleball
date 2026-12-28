import { fmtMinute, type Localized } from '@pnpb/shared'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { Field, Select, cx } from '../../components/ui.tsx'

/** Half-hour steps 00:00 … 24:00 */
export const TIME_OPTIONS = Array.from({ length: 49 }, (_, i) => i * 30)

export function TimeSelect({ label, value, onChange, allowEmpty }: { label: string; value: number | null; onChange: (v: number | null) => void; allowEmpty?: string }) {
  return (
    <Select label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}>
      {allowEmpty != null && <option value="">{allowEmpty}</option>}
      {TIME_OPTIONS.map((m) => (
        <option key={m} value={m}>{fmtMinute(m)}</option>
      ))}
    </Select>
  )
}

/** Toggle buttons for weekdays; empty = every day. */
export function WeekdayPicker({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  const { t } = useI18n()
  const f = useFormat()
  const btn = (active: boolean) => cx('min-h-11 min-w-11 rounded-full border-2 px-3 font-medium', active ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-300 bg-white')
  return (
    <div className="flex flex-wrap gap-1.5">
      <button type="button" className={btn(!value.length)} onClick={() => onChange([])} aria-pressed={!value.length}>{t('common.everyDay')}</button>
      {[1, 2, 3, 4, 5, 6, 0].map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={value.includes(d)}
          className={btn(value.includes(d))}
          onClick={() => onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d].sort())}
        >
          {f.weekday(d)}
        </button>
      ))}
    </div>
  )
}

const LANGS = [
  ['th', 'ไทย'],
  ['en', 'English'],
  ['zh', '中文'],
] as const

/** Thai is required; English and Chinese fall back to Thai when empty. */
export function LocalizedFields({ value, onChange, labelKey, required = true }: { value: Localized; onChange: (v: Localized) => void; labelKey: 'admin.courts.name' | 'admin.promos.name' | 'admin.promos.description'; required?: boolean }) {
  const { t } = useI18n()
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {LANGS.map(([k, lang]) => (
        <Field
          key={k}
          label={t(labelKey, { lang })}
          value={value[k] ?? ''}
          required={required && k === 'th'}
          onChange={(e) => onChange({ ...value, [k]: e.target.value })}
        />
      ))}
    </div>
  )
}
