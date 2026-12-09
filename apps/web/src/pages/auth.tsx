import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { WEB_URL } from '../lib/api.ts'
import { authClient } from '../lib/auth-client.ts'
import { errorKey, lineErrorKey } from '../lib/errors.ts'
import { useI18n } from '../lib/i18n.tsx'
import { refreshMe, usePublicConfig } from '../lib/queries.ts'
import { Centered } from '../components/Layout.tsx'
import { Alert, Button, Divider, Field } from '../components/ui.tsx'

function LineButton({ callback = '/', divider }: { callback?: string; divider: string }) {
  const { t } = useI18n()
  const { data: config } = usePublicConfig()
  const [loading, setLoading] = useState(false)
  if (!config?.line.enabled) return null
  return (
    <>
    <Button
      variant="line"
      full
      loading={loading}
      onClick={async () => {
        setLoading(true)
        await authClient.signIn.social({ provider: 'line', callbackURL: WEB_URL + callback, errorCallbackURL: `${WEB_URL}/login` })
      }}
    >
      <svg viewBox="0 0 24 24" className="size-6" aria-hidden fill="currentColor">
        <path d="M12 3C6.5 3 2 6.6 2 11c0 3.9 3.5 7.2 8.3 7.9.3.1.8.2.9.5.1.3.1.7 0 1l-.1.9c0 .3-.2 1 .9.5s5.9-3.5 8-6C21.4 14.3 22 12.7 22 11c0-4.4-4.5-8-10-8Z" />
      </svg>
      {t('auth.withLine')}
    </Button>
    <Divider label={divider} />
    </>
  )
}

function PasswordField({ label, value, onChange, autoComplete }: { label: string; value: string; onChange: (v: string) => void; autoComplete: string }) {
  const { t } = useI18n()
  const [show, setShow] = useState(false)
  return (
    <div>
      <Field label={label} type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} required minLength={8} />
      <button type="button" onClick={() => setShow(!show)} className="mt-1 text-sm font-medium text-brand-700 underline underline-offset-4">
        {show ? t('auth.hidePassword') : t('auth.showPassword')}
      </button>
    </div>
  )
}

/** LOGIN — white card, green top bar. Deliberately looks different from sign-up. */
export function Login() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = params.get('next') || '/'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [unverified, setUnverified] = useState(false)
  const [resent, setResent] = useState(false)
  const [loading, setLoading] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setUnverified(false)
    const res = await authClient.signIn.email({ email, password })
    setLoading(false)
    if (res.error) {
      if (res.error.code === 'EMAIL_NOT_VERIFIED') setUnverified(true)
      setError(t(errorKey(res.error)))
      return
    }
    await refreshMe()
    navigate(next)
  }

  return (
    <Centered>
      <div className="overflow-hidden rounded-3xl border-2 border-brand-700 bg-white shadow-md">
        <div className="brand-header px-5 py-4 text-white">
          <h1 className="text-2xl font-bold">{t('auth.login.title')}</h1>
          <p className="text-white/90">{t('auth.login.sub')}</p>
        </div>
        <div className="p-5">
          {lineErrorKey(params.get('error')) && <div className="mb-4"><Alert kind="error">{t(lineErrorKey(params.get('error'))!)}</Alert></div>}
          <LineButton callback={next} divider={t('auth.orEmail')} />
          <form onSubmit={submit} className="flex flex-col gap-4">
            <Field label={t('auth.email')} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
            <PasswordField label={t('auth.password')} value={password} onChange={setPassword} autoComplete="current-password" />
            {error && <Alert kind="error">{error}</Alert>}
            {unverified && (
              <Button
                type="button"
                variant="secondary"
                disabled={resent}
                onClick={async () => {
                  await authClient.sendVerificationEmail({ email, callbackURL: `${WEB_URL}/?verified=1` })
                  setResent(true)
                }}
              >
                {resent ? t('auth.verifySent') : t('auth.resendVerify')}
              </Button>
            )}
            <Button type="submit" full loading={loading}>{t('auth.login.submit')}</Button>
            <Link to="/forgot-password" className="text-center font-medium text-brand-700 underline underline-offset-4">
              {t('auth.forgot')}
            </Link>
          </form>
        </div>
      </div>
      <div className="mt-5 rounded-2xl border-2 border-dashed border-gray-500 bg-white p-4 text-center">
        <p className="text-gray-800">{t('auth.noAccount')}</p>
        <Link to="/signup" className="mt-2 inline-block text-lg font-bold text-brand-700 underline underline-offset-4">
          {t('auth.signup.link')}
        </Link>
      </div>
    </Centered>
  )
}

/** SIGN UP — yellow top bar, "new account" wording, extra fields. */
export function Signup() {
  const { t, locale } = useI18n()
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', confirm: '' })
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [loading, setLoading] = useState(false)
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (form.password !== form.confirm) return setError(t('auth.passwordMismatch'))
    setLoading(true)
    setError(null)
    const res = await authClient.signUp.email({
      name: form.name.trim(),
      email: form.email.trim(),
      password: form.password,
      phone: form.phone.replace(/[\s-]/g, '') || undefined,
      locale,
      callbackURL: `${WEB_URL}/?verified=1`,
    } as Parameters<typeof authClient.signUp.email>[0])
    setLoading(false)
    if (res.error) return setError(t(errorKey(res.error)))
    setDone(true)
  }

  if (done) {
    return (
      <Centered>
        <Alert kind="success">
          <p className="text-lg font-bold">{t('auth.signup.doneTitle')}</p>
          <p className="mt-1">{t('auth.signup.doneBody', { email: form.email })}</p>
        </Alert>
        <Link to="/login" className="mt-4 block text-center font-semibold text-brand-700 underline underline-offset-4">
          {t('auth.backToLogin')}
        </Link>
      </Centered>
    )
  }

  return (
    <Centered>
      <Link to="/login" className="mb-3 inline-block font-medium text-brand-700 underline underline-offset-4">
        ← {t('auth.backToLogin')}
      </Link>
      <div className="overflow-hidden rounded-3xl border-2 border-lime-dark bg-white shadow-md">
        <div className="bg-lime px-5 py-4 text-brand-950">
          <p className="text-sm font-bold uppercase tracking-wide">{t('auth.signup.badge')}</p>
          <h1 className="text-2xl font-bold">{t('auth.signup.title')}</h1>
          <p>{t('auth.signup.sub')}</p>
        </div>
        <div className="p-5">
          <LineButton divider={t('auth.signup.orEmail')} />
          <form onSubmit={submit} className="flex flex-col gap-4">
            <Field label={t('profile.name')} value={form.name} onChange={(e) => set('name')(e.target.value)} autoComplete="name" required maxLength={80} />
            <Field label={t('auth.email')} type="email" value={form.email} onChange={(e) => set('email')(e.target.value)} autoComplete="email" required />
            <Field label={t('profile.phone')} type="tel" inputMode="tel" value={form.phone} onChange={(e) => set('phone')(e.target.value)} autoComplete="tel" hint={t('profile.phoneHint')} />
            <NewPasswordFields value={form.password} onChange={set('password')} confirm={form.confirm} onConfirm={set('confirm')} />
            {error && <Alert kind="error">{error}</Alert>}
            <Button type="submit" full loading={loading}>{t('auth.signup.submit')}</Button>
          </form>
        </div>
      </div>
    </Centered>
  )
}

export function ForgotPassword() {
  const { t } = useI18n()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)
  return (
    <Centered>
      <h1 className="mb-2 text-2xl font-bold">{t('auth.forgot.title')}</h1>
      <p className="mb-4 text-gray-800">{t('auth.forgot.sub')}</p>
      {sent ? (
        <Alert kind="success">{t('auth.forgot.sent')}</Alert>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault()
            setLoading(true)
            await authClient.requestPasswordReset({ email, redirectTo: `${WEB_URL}/reset-password` })
            setLoading(false)
            setSent(true)
          }}
        >
          <Field label={t('auth.email')} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          <Button type="submit" full loading={loading}>{t('auth.forgot.submit')}</Button>
        </form>
      )}
      <Link to="/login" className="mt-5 block text-center font-medium text-brand-700 underline underline-offset-4">
        {t('auth.backToLogin')}
      </Link>
    </Centered>
  )
}

export function ResetPassword() {
  const { t } = useI18n()
  const [params] = useSearchParams()
  const token = params.get('token')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [loading, setLoading] = useState(false)
  if (!token || params.get('error')) return <Centered><Alert kind="error">{t('auth.error.invalidToken')}</Alert></Centered>
  return (
    <Centered>
      <h1 className="mb-4 text-2xl font-bold">{t('auth.reset.title')}</h1>
      {done ? (
        <>
          <Alert kind="success">{t('auth.reset.done')}</Alert>
          <Link to="/login" className="mt-4 block text-center font-semibold text-brand-700 underline underline-offset-4">{t('auth.backToLogin')}</Link>
        </>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault()
            if (password !== confirm) return setError(t('auth.passwordMismatch'))
            setLoading(true)
            const res = await authClient.resetPassword({ newPassword: password, token })
            setLoading(false)
            if (res.error) setError(t(errorKey(res.error)))
            else setDone(true)
          }}
        >
          <NewPasswordFields value={password} onChange={setPassword} confirm={confirm} onConfirm={setConfirm} />
          {error && <Alert kind="error">{error}</Alert>}
          <Button type="submit" full loading={loading}>{t('auth.reset.submit')}</Button>
        </form>
      )}
    </Centered>
  )
}

/** New password + confirmation; returns the error text when they do not match. */
export function NewPasswordFields({ value, onChange, confirm, onConfirm }: { value: string; onChange: (v: string) => void; confirm: string; onConfirm: (v: string) => void }) {
  const { t } = useI18n()
  const mismatch = confirm.length > 0 && confirm !== value
  return (
    <>
      <PasswordField label={t('auth.newPassword')} value={value} onChange={onChange} autoComplete="new-password" />
      <p className="-mt-2 text-sm text-gray-700">{t('auth.passwordRule')}</p>
      <Field
        label={t('auth.confirmPassword')}
        type="password"
        value={confirm}
        onChange={(e) => onConfirm(e.target.value)}
        autoComplete="new-password"
        required
        error={mismatch ? t('auth.passwordMismatch') : null}
      />
    </>
  )
}

export { PasswordField }
