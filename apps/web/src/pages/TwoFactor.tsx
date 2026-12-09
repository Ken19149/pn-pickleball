import { useEffect, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router'
import QRCode from 'qrcode'
import { api } from '../lib/api.ts'
import { errorKey } from '../lib/errors.ts'
import { useI18n } from '../lib/i18n.tsx'
import { refreshMe, useMe } from '../lib/queries.ts'
import { Centered } from '../components/Layout.tsx'
import { Alert, Button, Field, PageTitle } from '../components/ui.tsx'

export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { t } = useI18n()
  const [saved, setSaved] = useState(false)
  return (
    <div className="flex flex-col gap-4">
      <Alert kind="warning">{t('twofa.recovery.warn')}</Alert>
      <ol className="grid grid-cols-2 gap-2 rounded-xl border-2 border-gray-400 bg-white p-4 font-mono text-lg">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ol>
      <Button variant="secondary" onClick={() => navigator.clipboard?.writeText(codes.join('\n'))}>{t('twofa.recovery.copy')}</Button>
      <label className="flex items-start gap-3 text-base">
        <input type="checkbox" className="mt-1 size-5" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        {t('twofa.recovery.saved')}
      </label>
      <Button disabled={!saved} onClick={onDone}>{t('common.continue')}</Button>
    </div>
  )
}

/** Staff security gate: set up 2FA (first time) or enter a code to unlock staff pages. */
export function StaffSecurity() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = params.get('next') || '/admin'
  const { data: me, isLoading } = useMe()
  const [setup, setSetup] = useState<{ secret: string; uri: string; qr: string } | null>(null)
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const mustEnroll = !!me && !me.twoFactor.enabled

  useEffect(() => {
    if (!mustEnroll || setup) return
    api<{ secret: string; uri: string }>('/api/me/2fa/setup', { method: 'POST' })
      .then(async (s) => setSetup({ ...s, qr: await QRCode.toDataURL(s.uri, { margin: 1, width: 240 }) }))
      .catch((e) => setError(t(errorKey(e))))
  }, [mustEnroll, setup, t])

  if (isLoading) return null
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent('/staff/security?next=' + next)}`} replace />
  if (!me.isStaff) return <Navigate to="/" replace />

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    try {
      if (mustEnroll) {
        const res = await api<{ recoveryCodes: string[] }>('/api/me/2fa/enable', { method: 'POST', json: { code } })
        setCodes(res.recoveryCodes)
      } else {
        await api('/api/me/2fa/verify', { method: 'POST', json: { code } })
        await refreshMe()
        navigate(next, { replace: true })
      }
    } catch (err) {
      setError(t(errorKey(err)))
    } finally {
      setLoading(false)
    }
  }

  if (codes) {
    return (
      <Centered>
        <PageTitle sub={t('twofa.recovery.sub')}>{t('twofa.recovery.title')}</PageTitle>
        <RecoveryCodes codes={codes} onDone={async () => { await refreshMe(); navigate(next, { replace: true }) }} />
      </Centered>
    )
  }

  return (
    <Centered>
      {mustEnroll ? (
        <>
          <PageTitle sub={t('twofa.setup.sub')}>{t('twofa.setup.title')}</PageTitle>
          <ol className="mb-4 list-decimal space-y-2 pl-5 text-base text-gray-900">
            <li>{t('twofa.setup.step1')}</li>
            <li>{t('twofa.setup.step2')}</li>
            <li>{t('twofa.setup.step3')}</li>
          </ol>
          {setup && (
            <div className="mb-4 flex flex-col items-center gap-2 rounded-2xl border-2 border-gray-300 bg-white p-4">
              <img src={setup.qr} alt="QR" className="size-60" />
              <p className="text-sm text-gray-700">{t('twofa.setup.manual')}</p>
              <code className="select-all break-all rounded bg-gray-100 px-2 py-1 text-base">{setup.secret}</code>
            </div>
          )}
        </>
      ) : (
        <PageTitle sub={t('twofa.verify.sub')}>{t('twofa.verify.title')}</PageTitle>
      )}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field
          label={t('twofa.code')}
          hint={mustEnroll ? undefined : t('twofa.verify.recoveryHint')}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          inputMode={mustEnroll ? 'numeric' : 'text'}
          autoComplete="one-time-code"
          required
        />
        {error && <Alert kind="error">{error}</Alert>}
        <Button type="submit" full loading={loading}>{mustEnroll ? t('twofa.setup.submit') : t('twofa.verify.submit')}</Button>
      </form>
    </Centered>
  )
}
