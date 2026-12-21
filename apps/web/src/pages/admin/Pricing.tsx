import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PROMOTION_TYPES, localized, type CourtDto, type PriceBandDto, type PromotionDto } from '@pnpb/shared'
import { ApiErr, api } from '../../lib/api.ts'
import { errorKey } from '../../lib/errors.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { queryClient, useMe } from '../../lib/queries.ts'
import { Alert, Badge, Button, Card, Field, PageTitle, Select, cx } from '../../components/ui.tsx'
import { Loading } from '../Book.tsx'
import { LocalizedFields, TimeSelect, WeekdayPicker } from './shared.tsx'

type PricingData = { bands: PriceBandDto[]; promotions: PromotionDto[]; today: string }
const KEY = ['admin', 'pricing']
const refresh = () =>
  Promise.all(
    [KEY, ['availability'], ['booking-info'], ['admin', 'day']].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  )

export function Pricing() {
  const { t } = useI18n()
  const { data: me } = useMe()
  const { data, isLoading, error } = useQuery({ queryKey: KEY, queryFn: () => api<PricingData>('/api/admin/pricing') })
  const { data: sched } = useQuery({ queryKey: ['admin', 'schedule'], queryFn: () => api<{ courts: CourtDto[] }>('/api/admin/schedule') })
  if (isLoading) return <Loading />
  if (error || !data || !me) return <Alert kind="error">{t(errorKey(error))}</Alert>
  const manage = me.permissions.includes('pricing.manage')
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <PageTitle>{t('admin.nav.pricing')}</PageTitle>
      <Bands initial={data.bands} manage={manage} />
      <Promotions data={data} courts={sched?.courts ?? []} manage={manage} />
    </div>
  )
}

function Bands({ initial, manage }: { initial: PriceBandDto[]; manage: boolean }) {
  const { t } = useI18n()
  const f = useFormat()
  const [bands, setBands] = useState(initial)
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => setBands(initial), [initial])
  const set = (i: number, patch: Partial<PriceBandDto>) => setBands((b) => b.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  async function save() {
    setBusy(true)
    setMsg(null)
    try {
      await api('/api/admin/pricing/bands', { method: 'PUT', json: { bands: bands.map(({ weekdays, startMinute, endMinute, price }) => ({ weekdays, startMinute, endMinute, price })) } })
      await refresh()
      setMsg({ kind: 'success', text: t('common.saved') })
    } catch (err) {
      setMsg({ kind: 'error', text: err instanceof ApiErr && err.message === 'Price bands overlap' ? t('admin.bands.overlap') : t(errorKey(err)) })
    } finally {
      setBusy(false)
    }
  }
  if (!manage) {
    return (
      <Card title={t('admin.bands.title')}>
        <ul>
          {bands.map((b, i) => (
            <li key={i}>{f.range(b.startMinute, b.endMinute)} · {f.baht(b.price)}</li>
          ))}
        </ul>
      </Card>
    )
  }
  return (
    <Card title={t('admin.bands.title')}>
      <p className="mb-3 text-gray-700">{t('admin.bands.hint')}</p>
      <div className="flex flex-col gap-3">
        {bands.map((b, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-xl border-2 border-line p-3">
            <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
              <TimeSelect label={t('common.from')} value={b.startMinute} onChange={(v) => set(i, { startMinute: v ?? 0 })} />
              <TimeSelect label={t('common.to')} value={b.endMinute} onChange={(v) => set(i, { endMinute: v ?? 0 })} />
              <Field label={t('admin.bands.price')} type="number" inputMode="numeric" min={0} required value={b.price} onChange={(e) => set(i, { price: Number(e.target.value) })} />
              <Button type="button" variant="danger" onClick={() => setBands((x) => x.filter((_, j) => j !== i))}>{t('common.delete')}</Button>
            </div>
            <div>
              <span className="mb-1 block font-medium">{t('admin.bands.days')}</span>
              <WeekdayPicker value={b.weekdays} onChange={(v) => set(i, { weekdays: v })} />
            </div>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setBands((x) => [...x, { weekdays: [], startMinute: x.at(-1)?.endMinute ?? 420, endMinute: 1320, price: 400 }])}>+ {t('admin.bands.addRow')}</Button>
          <Button loading={busy} onClick={() => void save()}>{t('common.save')}</Button>
        </div>
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      </div>
    </Card>
  )
}

const emptyPromo = (today: string): Omit<PromotionDto, 'id'> => ({
  name: { th: '' },
  description: { th: '' },
  startDate: today,
  endDate: today,
  weekdays: [],
  startMinute: null,
  endMinute: null,
  courtIds: [],
  type: 'amount',
  value: 50,
  active: true,
})

function Promotions({ data, courts, manage }: { data: PricingData; courts: CourtDto[]; manage: boolean }) {
  const { t, locale } = useI18n()
  const f = useFormat()
  const [editing, setEditing] = useState<(Omit<PromotionDto, 'id'> & { id?: number }) | null>(null)
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function run(fn: () => Promise<unknown>) {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
      await refresh()
      setEditing(null)
      setMsg({ kind: 'success', text: t('common.saved') })
    } catch (err) {
      setMsg({ kind: 'error', text: t(errorKey(err)) })
    } finally {
      setBusy(false)
    }
  }
  const state = (p: PromotionDto) => (p.endDate < data.today ? 'ended' : p.startDate > data.today ? 'upcoming' : 'running')

  return (
    <Card title={t('admin.promos.title')}>
      <p className="mb-3 text-gray-700">{t('admin.promos.hint')}</p>
      <ul className="flex flex-col gap-2">
        {data.promotions.map((p) => {
          const st = state(p)
          return (
            <li key={p.id} className={cx('rounded-xl border-2 p-3', st === 'running' && p.active ? 'border-lime-200 bg-lime-light' : 'border-line')}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{localized(p.name, locale)}</span>
                <span className="flex gap-1">
                  {!p.active && <Badge>{t('common.inactive')}</Badge>}
                  <Badge tone={st === 'running' ? 'green' : st === 'upcoming' ? 'blue' : 'gray'}>{t(`admin.promos.${st}`)}</Badge>
                </span>
              </div>
              <div className="text-gray-900">
                {t(`admin.promos.summary.${p.type}`, { value: p.value })} · {f.date(p.startDate, { day: 'numeric', month: 'short', year: 'numeric' })} – {f.date(p.endDate, { day: 'numeric', month: 'short', year: 'numeric' })}
              </div>
              <div className="text-sm text-gray-700">
                {p.weekdays.length ? p.weekdays.map((d) => f.weekday(d)).join(' ') : t('common.everyDay')} ·{' '}
                {p.startMinute != null && p.endMinute != null ? f.range(p.startMinute, p.endMinute) : t('admin.promos.anyTime')} ·{' '}
                {p.courtIds.length ? p.courtIds.map((id) => localized(courts.find((c) => c.id === id)?.name, locale)).join(', ') : t('common.allCourts')}
              </div>
              {manage && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => setEditing({ ...p, description: p.description ?? { th: '' } })}>{t('common.edit')}</Button>
                  <Button
                    variant="danger"
                    onClick={() => {
                      if (confirm(t('admin.promos.deleteConfirm'))) void run(() => api(`/api/admin/pricing/promotions/${p.id}`, { method: 'DELETE' }))
                    }}
                  >
                    {t('common.delete')}
                  </Button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {manage && !editing && (
        <Button variant="secondary" className="mt-3" onClick={() => setEditing(emptyPromo(data.today))}>+ {t('admin.promos.add')}</Button>
      )}
      {editing && (
        <form
          className="mt-4 flex flex-col gap-3 rounded-xl bg-brand-50 p-3"
          onSubmit={(e) => {
            e.preventDefault()
            const { id, ...body } = editing
            const json = { ...body, description: body.description?.th ? body.description : null }
            void run(() => (id ? api(`/api/admin/pricing/promotions/${id}`, { method: 'PUT', json }) : api('/api/admin/pricing/promotions', { method: 'POST', json })))
          }}
        >
          <LocalizedFields value={editing.name} onChange={(name) => setEditing({ ...editing, name })} labelKey="admin.promos.name" />
          <LocalizedFields value={editing.description ?? { th: '' }} onChange={(description) => setEditing({ ...editing, description })} labelKey="admin.promos.description" required={false} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('common.from')} type="date" required value={editing.startDate} onChange={(e) => setEditing({ ...editing, startDate: e.target.value })} />
            <Field label={t('common.to')} type="date" required min={editing.startDate} value={editing.endDate} onChange={(e) => setEditing({ ...editing, endDate: e.target.value })} />
            <Select label={t('admin.promos.type')} value={editing.type} onChange={(e) => setEditing({ ...editing, type: e.target.value as PromotionDto['type'] })}>
              {PROMOTION_TYPES.map((ty) => (
                <option key={ty} value={ty}>{t(`admin.promos.type.${ty}`)}</option>
              ))}
            </Select>
            <Field label={t('admin.promos.value')} type="number" inputMode="numeric" min={0} max={editing.type === 'percent' ? 100 : undefined} required value={editing.value} onChange={(e) => setEditing({ ...editing, value: Number(e.target.value) })} />
          </div>
          <div>
            <span className="mb-1 block font-medium">{t('admin.bands.days')}</span>
            <WeekdayPicker value={editing.weekdays} onChange={(weekdays) => setEditing({ ...editing, weekdays })} />
          </div>
          <fieldset>
            <legend className="mb-1 font-medium">{t('admin.promos.timeRange')}</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TimeSelect label={t('common.from')} value={editing.startMinute} allowEmpty={t('admin.promos.anyTime')} onChange={(v) => setEditing({ ...editing, startMinute: v })} />
              <TimeSelect label={t('common.to')} value={editing.endMinute} allowEmpty={t('admin.promos.anyTime')} onChange={(v) => setEditing({ ...editing, endMinute: v })} />
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-1 font-medium">{t('admin.courts.title')}</legend>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" aria-pressed={!editing.courtIds.length} onClick={() => setEditing({ ...editing, courtIds: [] })} className={cx('min-h-11 rounded-full border-2 px-3', !editing.courtIds.length ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-300 bg-white')}>
                {t('common.allCourts')}
              </button>
              {courts.map((c) => {
                const on = editing.courtIds.includes(c.id)
                return (
                  <button key={c.id} type="button" aria-pressed={on} onClick={() => setEditing({ ...editing, courtIds: on ? editing.courtIds.filter((x) => x !== c.id) : [...editing.courtIds, c.id] })} className={cx('min-h-11 rounded-full border-2 px-3', on ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-300 bg-white')}>
                    {localized(c.name, locale)}
                  </button>
                )
              })}
            </div>
          </fieldset>
          <label className="flex min-h-11 items-center gap-2 font-medium">
            <input type="checkbox" className="size-5" checked={editing.active} onChange={(e) => setEditing({ ...editing, active: e.target.checked })} />
            {t('common.active')}
          </label>
          <div className="flex gap-2">
            <Button type="submit" loading={busy}>{t('common.save')}</Button>
            <Button type="button" variant="secondary" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
          </div>
        </form>
      )}
      {msg && <div className="mt-3"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
    </Card>
  )
}
