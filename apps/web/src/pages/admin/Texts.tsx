import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { DEFAULT_TEXTS, LOCALES, allowedPlaceholders, placeholdersOf, type AdminTextOverride, type Locale, type TextKey } from '@pnpb/shared'
import { api } from '../../lib/api.ts'
import { errorKey } from '../../lib/errors.ts'
import { TEXTS_QUERY, useFormat, useI18n } from '../../lib/i18n.tsx'
import { queryClient } from '../../lib/queries.ts'
import { Alert, Badge, Button, Field, PageTitle, cx } from '../../components/ui.tsx'
import { Pencil, RotateCcw } from 'lucide-react'

const LANG: Record<Locale, string> = { th: 'ไทย', en: 'English', zh: '中文' }
const KEYS = Object.keys(DEFAULT_TEXTS.th) as TextKey[]
const PAGE = 30
type Filter = 'all' | 'changed' | 'missing'

const chip = (on: boolean) => cx('min-h-11 rounded-full border-2 px-4 font-medium', on ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-300 bg-white')

/** Office / admin: change any text of the website, LINE messages and emails (SPEC §11). */
export function Texts() {
  const { t } = useI18n()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [shown, setShown] = useState(PAGE)
  const [open, setOpen] = useState<TextKey | null>(null)
  const { data, error } = useQuery({ queryKey: ['admin', 'texts'], queryFn: () => api<{ overrides: AdminTextOverride[] }>('/api/admin/texts') })
  const byKey = useMemo(() => {
    const m = new Map<TextKey, Partial<Record<Locale, AdminTextOverride>>>()
    for (const o of data?.overrides ?? []) m.set(o.key, { ...m.get(o.key), [o.locale]: o })
    return m
  }, [data])

  const missing = (k: TextKey) => LOCALES.some((l) => DEFAULT_TEXTS[l][k] == null && !byKey.get(k)?.[l])
  const needle = q.trim().toLowerCase()
  const rows = KEYS.filter((k) => {
    if (filter === 'changed' && !byKey.has(k)) return false
    if (filter === 'missing' && !missing(k)) return false
    if (!needle) return true
    return k.toLowerCase().includes(needle) || LOCALES.some((l) => (byKey.get(k)?.[l]?.value ?? DEFAULT_TEXTS[l][k] ?? '').toLowerCase().includes(needle))
  })

  if (error) return <Alert kind="error">{t(errorKey(error))}</Alert>
  return (
    <div>
      <PageTitle>{t('admin.nav.texts')}</PageTitle>
      <p className="mb-4 text-gray-800">{t('admin.texts.intro')}</p>
      <div className="mb-4 flex flex-col gap-3">
        <Field label={t('admin.texts.search')} hint={t('admin.texts.searchHint')} type="search" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE) }} />
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('admin.bookings.show')}>
          {(['all', 'changed', 'missing'] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} className={chip(filter === f)} onClick={() => { setFilter(f); setShown(PAGE) }}>
              {t(`admin.texts.filter.${f}`)}
            </button>
          ))}
        </div>
      </div>
      <p className="mb-2 text-gray-700" aria-live="polite">{data ? t('admin.texts.count', { n: rows.length }) : t('common.loading')}</p>
      <ul className="flex flex-col gap-2">
        {rows.slice(0, shown).map((k) =>
          open === k ? (
            <TextEditor key={k} textKey={k} overrides={byKey.get(k) ?? {}} onClose={() => setOpen(null)} />
          ) : (
            <li key={k} className="rounded-xl border-2 border-line bg-white p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <code className="text-sm text-gray-700 [overflow-wrap:anywhere]">{k}</code>
                <div className="flex flex-wrap items-center gap-2">
                  {byKey.has(k) && <Badge tone="amber">{t('admin.texts.changed')}</Badge>}
                  {missing(k) && <Badge tone="red">{t('admin.texts.missing')}</Badge>}
                  <Button variant="secondary" className="min-h-10! px-3! py-1!" onClick={() => setOpen(k)} aria-label={`${t('common.edit')} ${k}`}>
                    <Pencil className="size-4" aria-hidden /> {t('common.edit')}
                  </Button>
                </div>
              </div>
              <dl className="mt-2 grid gap-1">
                {LOCALES.map((l) => {
                  const v = byKey.get(k)?.[l]?.value ?? DEFAULT_TEXTS[l][k]
                  return (
                    <div key={l} className="grid grid-cols-[4.5rem_1fr] gap-2">
                      <dt className="text-sm font-medium text-gray-700">{LANG[l]}</dt>
                      <dd className={cx('[overflow-wrap:anywhere]', v == null && 'text-red-700 italic', byKey.get(k)?.[l] && 'font-medium')}>{v ?? t('admin.texts.noText')}</dd>
                    </div>
                  )
                })}
              </dl>
            </li>
          ),
        )}
      </ul>
      {rows.length > shown && (
        <Button variant="secondary" full className="mt-4" onClick={() => setShown((n) => n + PAGE)}>{t('admin.texts.showMore', { n: rows.length - shown })}</Button>
      )}
    </div>
  )
}

function TextEditor({ textKey: k, overrides, onClose }: { textKey: TextKey; overrides: Partial<Record<Locale, AdminTextOverride>>; onClose: () => void }) {
  const { t } = useI18n()
  const f = useFormat()
  const start = Object.fromEntries(LOCALES.map((l) => [l, overrides[l]?.value ?? DEFAULT_TEXTS[l][k] ?? ''])) as Record<Locale, string>
  const [values, setValues] = useState(start)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const allowed = allowedPlaceholders(k)
  const changed = LOCALES.filter((l) => values[l].trim() !== start[l].trim())

  async function send(list: { locale: Locale; value: string | null }[]) {
    setBusy(true)
    setError(null)
    try {
      let last: { overrides: AdminTextOverride[] } | null = null
      for (const x of list) last = await api('/api/admin/texts', { method: 'PUT', json: { locale: x.locale, key: k, value: x.value } })
      if (last) queryClient.setQueryData(['admin', 'texts'], last)
      await queryClient.invalidateQueries({ queryKey: TEXTS_QUERY })
      onClose()
    } catch (err) {
      setError(t(errorKey(err)))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="rounded-xl border-2 border-brand-600 bg-white p-3 shadow-md">
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void send(changed.map((l) => ({ locale: l, value: values[l] })))
        }}
      >
        <code className="text-sm text-gray-700 [overflow-wrap:anywhere]">{k}</code>
        {allowed.length > 0 && <p className="text-sm text-gray-800">{t('admin.texts.placeholders', { list: allowed.map((p) => `{${p}}`).join(' ') })}</p>}
        {LOCALES.map((l) => {
          const def = DEFAULT_TEXTS[l][k]
          const unknown = placeholdersOf(values[l]).filter((p) => !allowed.includes(p))
          const dropped = placeholdersOf(def ?? DEFAULT_TEXTS.th[k] ?? '').filter((p) => values[l].trim() && !placeholdersOf(values[l]).includes(p))
          const o = overrides[l]
          return (
            <div key={l} className="flex flex-col gap-1">
              <label className="block">
                <span className="mb-1 flex flex-wrap items-center gap-2 font-medium">{LANG[l]} {o && <Badge tone="amber">{t('admin.texts.changed')}</Badge>}</span>
                <textarea
                  value={values[l]}
                  onChange={(e) => setValues({ ...values, [l]: e.target.value })}
                  rows={Math.min(8, Math.max(2, Math.ceil(values[l].length / 45)))}
                  maxLength={2000}
                  className="block w-full rounded-xl border-2 border-brand-300 bg-white px-3.5 py-2.5 text-base outline-none hover:border-brand-400 focus:border-brand-700 focus:ring-2 focus:ring-brand-500/30"
                />
              </label>
              {def != null && (o || values[l] !== def) && <p className="text-sm text-gray-700">{t('admin.texts.default')}: {def}</p>}
              {unknown.length > 0 && <p className="text-sm font-medium text-red-700">{t('admin.texts.unknownPlaceholder', { list: unknown.map((p) => `{${p}}`).join(' ') })}</p>}
              {dropped.length > 0 && <p className="text-sm text-amber-800">{t('admin.texts.droppedPlaceholder', { list: dropped.map((p) => `{${p}}`).join(' ') })}</p>}
              {o && (
                <div className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                  <span>{t('admin.texts.changedBy', { name: o.updatedBy ?? '—', at: f.dateTime(o.updatedAt) })}</span>
                  <Button type="button" variant="ghost" className="text-brand-700!" disabled={busy} onClick={() => void send([{ locale: l, value: null }])}>
                    <RotateCcw className="size-4" aria-hidden /> {t('admin.texts.reset')}
                  </Button>
                </div>
              )}
            </div>
          )
        })}
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" loading={busy} disabled={!changed.length}>{t('common.save')}</Button>
        </div>
      </form>
    </li>
  )
}
