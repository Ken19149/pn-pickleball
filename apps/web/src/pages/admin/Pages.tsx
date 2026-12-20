import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { LOCALES, PAGE_PLACEHOLDERS, PAGE_SLUGS, fillPage, isLocale, isPageSlug, placeholdersOf, type AdminPageDto, type BookingInfo, type Locale, type PageSlug } from '@pnpb/shared'
import { api } from '../../lib/api.ts'
import { errorKey } from '../../lib/errors.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { queryClient } from '../../lib/queries.ts'
import { Alert, Button, Card, Field, PageTitle, cx } from '../../components/ui.tsx'
import { Markdown } from '../../components/Markdown.tsx'
import { Bold, ExternalLink, Heading2, Link2, List, ListOrdered, RotateCcw } from 'lucide-react'

const LANG: Record<Locale, string> = { th: 'ไทย', en: 'English', zh: '中文' }
const chip = (on: boolean) => cx('min-h-11 rounded-full border-2 px-4 font-medium', on ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-300 bg-white')

/** Office / admin: Rules, Privacy and Terms, per language (SPEC §11). */
export function Pages() {
  const { t } = useI18n()
  const [params, setParams] = useSearchParams()
  const slug: PageSlug = isPageSlug(params.get('page')) ? (params.get('page') as PageSlug) : 'rules'
  const locale: Locale = isLocale(params.get('lang')) ? (params.get('lang') as Locale) : 'th'
  const [dirty, setDirty] = useState(false)
  const go = (patch: { page?: PageSlug; lang?: Locale }) => {
    if (dirty && !confirm(t('admin.pages.discard'))) return
    setDirty(false)
    setParams({ page: patch.page ?? slug, lang: patch.lang ?? locale }, { replace: true })
  }
  const { data, error } = useQuery({ queryKey: ['admin', 'page', slug], queryFn: () => api<AdminPageDto>(`/api/admin/pages/${slug}`) })

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>{t('admin.nav.pages')}</PageTitle>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('admin.nav.pages')}>
        {PAGE_SLUGS.map((s) => (
          <button key={s} type="button" aria-pressed={slug === s} className={chip(slug === s)} onClick={() => go({ page: s })}>{t(`page.${s}`)}</button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('admin.pages.language')}>
        {LOCALES.map((l) => (
          <button key={l} type="button" aria-pressed={locale === l} className={chip(locale === l)} onClick={() => go({ lang: l })}>
            {LANG[l]}{data && !data.pages[l].saved && <span className="ml-1 text-sm opacity-80">· {t('admin.pages.draftShort')}</span>}
          </button>
        ))}
      </div>
      {error && <Alert kind="error">{t(errorKey(error))}</Alert>}
      {data && <PageEditor key={`${slug}-${locale}`} data={data} slug={slug} locale={locale} onDirty={setDirty} />}
    </div>
  )
}

function PageEditor({ data, slug, locale, onDirty }: { data: AdminPageDto; slug: PageSlug; locale: Locale; onDirty: (d: boolean) => void }) {
  const { t } = useI18n()
  const f = useFormat()
  const page = data.pages[locale]
  const [title, setTitle] = useState(page.title)
  const [body, setBody] = useState(page.body)
  const [tab, setTab] = useState<'edit' | 'preview'>('edit')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const { data: info } = useQuery({ queryKey: ['booking-info'], queryFn: () => api<BookingInfo>('/api/public/booking-info') })
  const dirty = title !== page.title || body !== page.body
  useEffect(() => onDirty(dirty), [dirty, onDirty])
  // Leaving the page with unsaved text asks first.
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [dirty])
  const unknown = placeholdersOf(body).filter((p) => !(PAGE_PLACEHOLDERS as readonly string[]).includes(p))

  /** Toolbar: wrap the selection or start the current line(s) with a marker. */
  function format(kind: 'h2' | 'ul' | 'ol' | 'bold' | 'link') {
    const el = area.current
    if (!el) return
    const [a, b] = [el.selectionStart, el.selectionEnd]
    const sel = body.slice(a, b)
    let next: string
    let caret: [number, number]
    if (kind === 'bold' || kind === 'link') {
      const inner = sel || t(kind === 'bold' ? 'admin.pages.boldText' : 'admin.pages.linkText')
      const wrapped = kind === 'bold' ? `**${inner}**` : `[${inner}](https://)`
      next = body.slice(0, a) + wrapped + body.slice(b)
      caret = kind === 'bold' ? [a + 2, a + 2 + inner.length] : [a + inner.length + 3, a + inner.length + 11]
    } else {
      const lineStart = body.lastIndexOf('\n', a - 1) + 1
      const block = body.slice(lineStart, b)
      const lines = block.split('\n').map((l, i) => {
        const plain = l.replace(/^(#{1,3}\s+|[-*•]\s+|\d+[.)]\s+)/, '')
        return kind === 'h2' ? `## ${plain}` : kind === 'ul' ? `- ${plain}` : `${i + 1}. ${plain}`
      })
      const text = lines.join('\n')
      next = body.slice(0, lineStart) + text + body.slice(b)
      caret = [lineStart + text.length, lineStart + text.length]
    }
    setBody(next)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(...caret)
    })
  }

  async function run(fn: () => Promise<AdminPageDto>, okText: string) {
    setBusy(true)
    setMsg(null)
    try {
      const next = await fn()
      queryClient.setQueryData(['admin', 'page', slug], next)
      await queryClient.invalidateQueries({ queryKey: ['page', slug] })
      setTitle(next.pages[locale].title)
      setBody(next.pages[locale].body)
      setMsg({ kind: 'success', text: okText })
    } catch (err) {
      setMsg({ kind: 'error', text: t(errorKey(err)) })
    } finally {
      setBusy(false)
    }
  }

  const tool = 'inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg border-2 border-brand-300 bg-white px-2 hover:border-brand-500'
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void run(() => api(`/api/admin/pages/${slug}/${locale}`, { method: 'PUT', json: { title, body } }), t('common.saved'))
      }}
    >
      {page.saved ? (
        <p className="text-gray-800">{t('admin.pages.savedBy', { name: page.updatedBy ?? '—', at: page.updatedAt ? f.dateTime(page.updatedAt) : '—' })}</p>
      ) : (
        <Alert kind="warning">{locale === 'th' ? t('admin.pages.draft') : data.pages.th.saved ? t('admin.pages.draftShowsThai') : t('admin.pages.draft')}</Alert>
      )}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Field label={t('admin.pages.title')} value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} />

      <div className="flex gap-2" role="tablist">
        {(['edit', 'preview'] as const).map((x) => (
          <button key={x} type="button" role="tab" aria-selected={tab === x} className={chip(tab === x)} onClick={() => setTab(x)}>{t(`admin.pages.${x}`)}</button>
        ))}
      </div>
      {tab === 'edit' ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-1.5" role="toolbar" aria-label={t('admin.pages.format')}>
            <button type="button" className={tool} onClick={() => format('h2')} aria-label={t('admin.pages.heading')} title={t('admin.pages.heading')}><Heading2 className="size-5" aria-hidden /></button>
            <button type="button" className={tool} onClick={() => format('bold')} aria-label={t('admin.pages.bold')} title={t('admin.pages.bold')}><Bold className="size-5" aria-hidden /></button>
            <button type="button" className={tool} onClick={() => format('ul')} aria-label={t('admin.pages.list')} title={t('admin.pages.list')}><List className="size-5" aria-hidden /></button>
            <button type="button" className={tool} onClick={() => format('ol')} aria-label={t('admin.pages.numbered')} title={t('admin.pages.numbered')}><ListOrdered className="size-5" aria-hidden /></button>
            <button type="button" className={tool} onClick={() => format('link')} aria-label={t('admin.pages.link')} title={t('admin.pages.link')}><Link2 className="size-5" aria-hidden /></button>
          </div>
          <label className="block">
            <span className="sr-only">{t('admin.pages.body')}</span>
            <textarea
              ref={area}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              required
              rows={18}
              maxLength={50_000}
              className="block w-full rounded-xl border-2 border-brand-300 bg-white px-3.5 py-2.5 font-mono text-base leading-relaxed outline-none hover:border-brand-400 focus:border-brand-700 focus:ring-2 focus:ring-brand-500/30"
            />
          </label>
          <details className="rounded-xl bg-white p-3 text-sm text-gray-800">
            <summary className="cursor-pointer font-medium">{t('admin.pages.help')}</summary>
            <ul className="mt-2 flex flex-col gap-1">
              <li><code>## …</code> {t('admin.pages.heading')} · <code>- …</code> {t('admin.pages.list')} · <code>1. …</code> {t('admin.pages.numbered')}</li>
              <li><code>**…**</code> {t('admin.pages.bold')} · <code>[text](https://…)</code> {t('admin.pages.link')}</li>
              <li>{t('admin.pages.blankLine')}</li>
              <li>{t('admin.pages.placeholders')}</li>
              {PAGE_PLACEHOLDERS.map((p) => (
                <li key={p}><code>{`{${p}}`}</code> → {info ? fillPage(`{${p}}`, info.rules) : '…'}</li>
              ))}
            </ul>
          </details>
        </div>
      ) : (
        <Card>
          <h2 className="mb-3 font-display text-2xl font-bold text-brand-950">{title}</h2>
          <Markdown source={info ? fillPage(body, info.rules) : body} />
        </Card>
      )}
      {unknown.length > 0 && <p className="text-sm text-amber-800">{t('admin.pages.unknownPlaceholder', { list: unknown.map((p) => `{${p}}`).join(' ') })}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" loading={busy} disabled={!dirty && page.saved}>{t('common.save')}</Button>
        {dirty && <Button type="button" variant="secondary" onClick={() => { setTitle(page.title); setBody(page.body) }}>{t('admin.pages.undo')}</Button>}
        {page.saved && (
          <Button
            type="button"
            variant="ghost"
            className="text-red-700!"
            disabled={busy}
            onClick={() => confirm(t('admin.pages.resetConfirm')) && void run(() => api(`/api/admin/pages/${slug}/${locale}`, { method: 'DELETE' }), t('admin.pages.resetDone'))}
          >
            <RotateCcw className="size-4" aria-hidden /> {t('admin.pages.reset')}
          </Button>
        )}
        <Link to={`/${slug}`} target="_blank" className="ml-auto inline-flex items-center gap-1 font-medium text-brand-700 underline underline-offset-4">
          {t('admin.pages.open')} <ExternalLink className="size-4" aria-hidden />
        </Link>
      </div>
    </form>
  )
}
