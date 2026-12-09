import { createContext, use, useRef, useState, type ReactNode } from 'react'
import { ApiErr, api } from '../lib/api.ts'
import { errorKey } from '../lib/errors.ts'
import { useI18n } from '../lib/i18n.tsx'
import { refreshMe } from '../lib/queries.ts'
import { Alert, Button, Field } from './ui.tsx'

/**
 * Dangerous admin actions need a fresh 2FA code. Wrap them with `run(fn)`: if the API
 * answers REAUTH_REQUIRED (or TWO_FACTOR_REQUIRED) we ask for a code and retry once.
 */
type Run = <T>(fn: () => Promise<T>) => Promise<T>
const Ctx = createContext<Run | null>(null)

export function StepUpProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const pending = useRef<{ resolve: () => void; reject: (e: unknown) => void } | null>(null)

  const run: Run = async (fn) => {
    try {
      return await fn()
    } catch (err) {
      if (!(err instanceof ApiErr) || (err.code !== 'REAUTH_REQUIRED' && err.code !== 'TWO_FACTOR_REQUIRED')) throw err
      await new Promise<void>((resolve, reject) => {
        pending.current = { resolve, reject }
        setCode('')
        setError(null)
        setOpen(true)
      })
      return fn()
    }
  }

  async function submit() {
    setLoading(true)
    setError(null)
    try {
      await api('/api/me/2fa/verify', { method: 'POST', json: { code } })
      await refreshMe()
      setOpen(false)
      pending.current?.resolve()
    } catch (err) {
      setError(t(errorKey(err)))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Ctx value={run}>
      {children}
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" role="dialog" aria-modal>
          <form
            className="w-full max-w-sm rounded-2xl bg-white p-5"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <h2 className="text-xl font-bold">{t('stepUp.title')}</h2>
            <p className="mb-4 mt-1 text-gray-800">{t('stepUp.body')}</p>
            <Field label={t('twofa.code')} value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" autoFocus required />
            {error && <div className="mt-3"><Alert kind="error">{error}</Alert></div>}
            <div className="mt-4 flex gap-2">
              <Button
                type="button"
                variant="secondary"
                className="flex-1"
                onClick={() => {
                  setOpen(false)
                  pending.current?.reject(new ApiErr(403, 'REAUTH_REQUIRED'))
                }}
              >
                {t('common.cancel')}
              </Button>
              <Button type="submit" className="flex-1" loading={loading}>{t('common.confirm')}</Button>
            </div>
          </form>
        </div>
      )}
    </Ctx>
  )
}

export function useStepUp() {
  const run = use(Ctx)
  if (!run) throw new Error('useStepUp outside StepUpProvider')
  return run
}
