import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { LOCALES, isLocale, type LoginEventDto, type Me } from '@pnpb/shared'
import { api, WEB_URL } from '../lib/api.ts'
import { authClient } from '../lib/auth-client.ts'
import { errorKey, lineErrorKey } from '../lib/errors.ts'
import { useI18n } from '../lib/i18n.tsx'
import { refreshMe, useMe, usePublicConfig } from '../lib/queries.ts'
import { logout } from '../components/AccountMenu.tsx'
import { LoginHistory } from '../components/LoginHistory.tsx'
import { useStepUp } from '../components/StepUp.tsx'
import { Alert, Badge, Button, Card, Field, PageTitle, Select } from '../components/ui.tsx'
import { NewPasswordFields, PasswordField } from './auth.tsx'
import { RecoveryCodes } from './TwoFactor.tsx'
import { ArrowRight, Check, LogOut } from 'lucide-react'
import { Avatar } from '../components/Avatar.tsx'

const LANGUAGE_NAMES = { th: 'ไทย', en: 'English', zh: '中文' } as const

function Details({ me }: { me: Me }) {
  const { t, setLocale } = useI18n()
  const [name, setName] = useState(me.name)
  const [phone, setPhone] = useState(me.phone ?? '')
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    setName(me.name)
    setPhone(me.phone ?? '')
  }, [me])
  async function save(e: FormEvent) {
    e.preventDefault()
    setLoading(true)
    try {
      await api('/api/me', { method: 'PATCH', json: { name, phone: phone.trim() || null } })
      await refreshMe()
      setMsg({ kind: 'success', text: t('common.saved') })
    } catch (err) {
      setMsg({ kind: 'error', text: t(errorKey(err)) })
    } finally {
      setLoading(false)
    }
  }
  return (
    <Card title={t('profile.details')}>
      <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="text-gray-700">{t('profile.memberId')}</dt>
        <dd className="font-mono font-semibold">{me.shortId}</dd>
        <dt className="text-gray-700">{t('auth.email')}</dt>
        <dd className="break-all">{me.email ?? <span className="text-gray-600">{t('profile.noEmail')}</span>}</dd>
      </dl>
      <form onSubmit={save} className="flex flex-col gap-4">
        <Field label={t('profile.name')} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
        <Field label={t('profile.phone')} type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} hint={t('profile.phoneHint')} />
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        <Button type="submit" loading={loading}>{t('common.save')}</Button>
      </form>
      <div className="mt-4 border-t-2 border-line pt-4">
        <Select
          label={t('profile.language')}
          hint={t('profile.languageHint')}
          value={me.locale}
          onChange={async (e) => {
            const l = e.target.value
            if (!isLocale(l)) return
            setLocale(l)
            await api('/api/me', { method: 'PATCH', json: { locale: l } }).then(refreshMe, () => {})
          }}
        >
          {LOCALES.map((l) => (
            <option key={l} value={l} lang={l}>{LANGUAGE_NAMES[l]}</option>
          ))}
        </Select>
      </div>
    </Card>
  )
}

/** Message after coming back from LINE's "connect" screen. */
function LineResult() {
  const { t } = useI18n()
  const [params] = useSearchParams()
  const errorText = lineErrorKey(params.get('error'))
  if (errorText) return <div className="mb-4"><Alert kind="error">{t(errorText)}</Alert></div>
  if (params.get('line') === 'connected') return <div className="mb-4"><Alert kind="success">{t('profile.lineConnected')}</Alert></div>
  return null
}

function Logins({ me }: { me: Me }) {
  const { t } = useI18n()
  const { data: config } = usePublicConfig()
  const hasLine = me.providers.includes('line')
  const hasPassword = me.providers.includes('credential')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  return (
    <Card title={t('profile.logins')}>
      <LineResult />
      <ul className="mb-4 flex flex-wrap gap-2">
        {hasLine && <Badge tone="green"><Check className="size-4" aria-hidden /> LINE</Badge>}
        {hasPassword && <Badge tone="green"><Check className="size-4" aria-hidden /> {t('auth.email')}</Badge>}
      </ul>
      {!hasLine && config?.line.enabled && (
        <Button variant="line" onClick={() => authClient.linkSocial({ provider: 'line', callbackURL: `${WEB_URL}/profile?line=connected`, errorCallbackURL: `${WEB_URL}/profile` })}>
          {t('profile.connectLine')}
        </Button>
      )}
      {hasPassword && (
        <form
          className="mt-4 flex flex-col gap-4 border-t-2 border-line pt-4"
          onSubmit={async (e) => {
            e.preventDefault()
            if (next !== confirm) return setMsg({ kind: 'error', text: t('auth.passwordMismatch') })
            const res = await authClient.changePassword({ currentPassword: current, newPassword: next, revokeOtherSessions: true })
            if (res.error) setMsg({ kind: 'error', text: t(errorKey(res.error)) })
            else {
              setMsg({ kind: 'success', text: t('profile.passwordChanged') })
              setCurrent('')
              setNext('')
              setConfirm('')
            }
          }}
        >
          <h3 className="font-bold">{t('profile.changePassword')}</h3>
          <PasswordField label={t('profile.currentPassword')} value={current} onChange={setCurrent} autoComplete="current-password" />
          <NewPasswordFields value={next} onChange={setNext} confirm={confirm} onConfirm={setConfirm} />
          {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
          <Button type="submit" variant="secondary">{t('profile.changePassword')}</Button>
        </form>
      )}
    </Card>
  )
}

function Security({ me }: { me: Me }) {
  const { t } = useI18n()
  const stepUp = useStepUp()
  const [codes, setCodes] = useState<string[] | null>(null)
  if (!me.isStaff) return null
  return (
    <Card title={t('twofa.title')}>
      {codes ? (
        <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />
      ) : me.twoFactor.enabled ? (
        <div className="flex flex-col gap-3">
          <Alert kind="success">{t('twofa.on')}</Alert>
          <Button
            variant="secondary"
            onClick={async () => {
              const res = await stepUp(() => api<{ recoveryCodes: string[] }>('/api/me/2fa/recovery-codes', { method: 'POST' }))
              setCodes(res.recoveryCodes)
            }}
          >
            {t('twofa.recovery.regenerate')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Alert kind={me.twoFactor.required ? 'warning' : 'info'}>{me.twoFactor.required ? t('twofa.requiredOff') : t('twofa.off')}</Alert>
          <Link to="/staff/security?next=/profile" className="font-semibold text-brand-700 underline underline-offset-4">{t('twofa.setup.title')} <ArrowRight className="inline size-4" aria-hidden /></Link>
        </div>
      )}
    </Card>
  )
}

function History() {
  const { t } = useI18n()
  const { data } = useQuery({ queryKey: ['me', 'logins'], queryFn: () => api<LoginEventDto[]>('/api/me/logins') })
  return (
    <Card title={t('profile.history')}>
      <LoginHistory rows={data ?? []} />
    </Card>
  )
}

export function Profile() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const { data: me, isLoading } = useMe()
  const [deletionAsked, setDeletionAsked] = useState(false)
  if (isLoading) return null
  if (!me) return <Navigate to="/login?next=/profile" replace />
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-4">
        <Avatar name={me.name} image={me.image} className="size-16 text-2xl" />
        <div className="min-w-0 [&>div]:mb-0">
          <PageTitle sub={<>{me.name} · <span className="font-mono">{me.shortId}</span>{me.isStaff && <> · {t(`role.${me.role}`)}</>}</>}>{t('profile.title')}</PageTitle>
        </div>
      </div>
      <Details me={me} />
      <Logins me={me} />
      <Security me={me} />
      <History />
      <Button variant="secondary" full onClick={() => logout(navigate)}>
        <LogOut className="size-5" aria-hidden /> {t('nav.logout')}
      </Button>
      <Card>
        <h3 className="font-bold">{t('profile.delete.title')}</h3>
        <p className="mb-3 mt-1 text-gray-800">{t('profile.delete.body')}</p>
        {deletionAsked ? (
          <Alert kind="success">{t('profile.delete.sent')}</Alert>
        ) : (
          <Button
            variant="danger"
            onClick={async () => {
              if (!confirm(t('profile.delete.confirm'))) return
              await api('/api/me/request-deletion', { method: 'POST' })
              setDeletionAsked(true)
            }}
          >
            {t('profile.delete.button')}
          </Button>
        )}
      </Card>
    </div>
  )
}
