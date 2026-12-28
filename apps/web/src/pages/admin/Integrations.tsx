import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { IntegrationGroup, TextKey } from '@pnpb/shared'
import { API_URL, WEB_URL, api } from '../../lib/api.ts'
import { errorKey } from '../../lib/errors.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { queryClient } from '../../lib/queries.ts'
import { useStepUp } from '../../components/StepUp.tsx'
import { Alert, Badge, Button, Card, Field, PageTitle, Select } from '../../components/ui.tsx'

type Row = {
  key: string
  group: IntegrationGroup
  secret: boolean
  boolean?: boolean
  default?: string
  hint: string
  isSet: boolean
  value: string | null
  updatedAt: string | null
  updatedBy: string | null
}

function SettingRow({ row }: { row: Row }) {
  const { t } = useI18n()
  const f = useFormat()
  const stepUp = useStepUp()
  const [value, setValue] = useState(row.secret ? '' : (row.value ?? (row.boolean ? (row.default ?? '') : '')))
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [loading, setLoading] = useState(false)
  async function save(v: string | null) {
    setLoading(true)
    setMsg(null)
    try {
      const rows = await stepUp(() => api<Row[]>('/api/admin/integrations', { method: 'PUT', json: { key: row.key, value: v } }))
      queryClient.setQueryData(['admin', 'integrations'], rows)
      await queryClient.invalidateQueries({ queryKey: ['public-config'] })
      if (row.secret) setValue('')
      setMsg({ kind: 'success', text: t('common.saved') })
    } catch (err) {
      setMsg({ kind: 'error', text: t(errorKey(err)) })
    } finally {
      setLoading(false)
    }
  }
  return (
    <form
      className="flex flex-col gap-2 border-t-2 border-line py-4 first:border-t-0 first:pt-0"
      onSubmit={(e) => {
        e.preventDefault()
        void save(value)
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{t(`settings.${row.key}` as TextKey)}</span>
        {row.isSet ? <Badge tone="green">{t('settings.set')}</Badge> : <Badge tone="amber">{t('settings.notSet')}</Badge>}
        {row.secret && <Badge>{t('settings.secret')}</Badge>}
      </div>
      {row.boolean ? (
        <Select label={t('settings.value')} value={value || 'false'} onChange={(e) => setValue(e.target.value)}>
          <option value="false">{t('common.no')}</option>
          <option value="true">{t('common.yes')}</option>
        </Select>
      ) : (
      <Field
        label={row.secret && row.isSet ? t('settings.replace') : t('settings.value')}
        type={row.secret ? 'password' : 'text'}
        autoComplete="off"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={row.secret && row.isSet ? '••••••••' : (row.default ?? '')}
        hint={row.hint}
      />
      )}
      {row.updatedAt && (
        <p className="text-sm text-gray-700">{t('settings.lastChanged', { when: f.dateTime(row.updatedAt), who: row.updatedBy ?? '—' })}</p>
      )}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={loading} disabled={!value && row.secret}>{t('common.save')}</Button>
        {row.isSet && (
          <Button type="button" variant="danger" onClick={() => confirm(t('settings.clearConfirm')) && save(null)}>{t('settings.clear')}</Button>
        )}
      </div>
    </form>
  )
}

function TestButton({ service, label }: { service: 'line' | 'linebot' | 'email' | 'stripe' | 'r2'; label?: string }) {
  const { t } = useI18n()
  const [res, setRes] = useState<{ ok: boolean; message: string } | null>(null)
  const [loading, setLoading] = useState(false)
  return (
    <div className="mt-2 flex flex-col gap-2">
      <Button
        variant="secondary"
        loading={loading}
        onClick={async () => {
          setLoading(true)
          setRes(await api<{ ok: boolean; message: string }>('/api/admin/integrations/test', { method: 'POST', json: { service } }).catch((e) => ({ ok: false, message: t(errorKey(e)) })))
          setLoading(false)
        }}
      >
        {label ?? t('settings.test')}
      </Button>
      {res && <Alert kind={res.ok ? 'success' : 'error'}>{res.message}</Alert>}
    </div>
  )
}

function Copy({ label, value }: { label: string; value: string }) {
  return (
    <div className="mb-2">
      <div className="text-sm text-gray-700">{label}</div>
      <code className="block select-all break-all rounded bg-gray-100 px-2 py-1">{value}</code>
    </div>
  )
}

/** A LIFF ID starts with its LINE Login channel's ID; a Messaging API channel ID here breaks login. */
function LineMismatch({ rows }: { rows: Row[] }) {
  const { t } = useI18n()
  const channelId = rows.find((r) => r.key === 'line.channelId')?.value?.trim()
  const liffChannel = rows.find((r) => r.key === 'line.liffId')?.value?.trim().split('-')[0]
  if (!channelId || !liffChannel || channelId === liffChannel) return null
  return <Alert kind="error">{t('settings.line.mismatch', { channel: liffChannel })}</Alert>
}

export function Integrations() {
  const { t } = useI18n()
  const { data } = useQuery({ queryKey: ['admin', 'integrations'], queryFn: () => api<Row[]>('/api/admin/integrations') })
  if (!data) return null
  // Rich menu "Book a court": a LIFF link with a path opens the booking page already signed in.
  const liffId = data.find((r) => r.key === 'line.liffId')?.value?.trim()
  const group = (g: IntegrationGroup) => data.filter((r) => r.group === g).map((r) => <SettingRow key={r.key} row={r} />)
  return (
    <div className="flex flex-col gap-5">
      <PageTitle sub={t('settings.sub')}>{t('admin.nav.integrations')}</PageTitle>
      <Card title="LINE">
        <div className="mb-4 rounded-xl bg-gray-50 p-3">
          <p className="mb-2 font-medium">{t('settings.line.paste')}</p>
          <Copy label="Callback URL (LINE Login → Callback URL)" value={`${API_URL}/api/auth/callback/line`} />
          <Copy label="LIFF Endpoint URL" value={WEB_URL} />
          {liffId && <Copy label={t('settings.line.richMenuBook')} value={`https://liff.line.me/${liffId}/book`} />}
        </div>
        {group('line')}
        <LineMismatch rows={data} />
        <TestButton service="line" />
        <TestButton service="linebot" label={t('settings.line.testBot')} />
      </Card>
      <Card title={t('settings.group.payments')}>
        <div className="mb-4 rounded-xl bg-gray-50 p-3">
          <p className="mb-2 font-medium">{t('settings.stripe.paste')}</p>
          <Copy label="Endpoint URL" value={`${API_URL}/api/webhooks/stripe`} />
          <Copy label={t('settings.stripe.events')} value="payment_intent.succeeded, payment_intent.payment_failed, payment_intent.canceled" />
        </div>
        {group('payments')}
        <TestButton service="stripe" />
      </Card>
      <Card title={t('settings.group.notifications')}>
        <p className="mb-3 text-sm text-gray-700">{t('settings.notify.quota')}</p>
        {group('notifications')}
      </Card>
      <Card title={t('settings.group.email')}>
        {group('email')}
        <TestButton service="email" />
      </Card>
      <Card title={t('settings.group.backup')}>
        <p className="mb-3 text-sm text-gray-700">{t('settings.r2.intro')}</p>
        {group('backup')}
        <TestButton service="r2" />
      </Card>
      <Card title={t('settings.group.security')}>{group('security')}</Card>
    </div>
  )
}
