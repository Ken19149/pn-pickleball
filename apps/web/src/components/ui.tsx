import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react'
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

type BtnVariant = 'primary' | 'accent' | 'secondary' | 'danger' | 'destroy' | 'line' | 'ghost'
const btn: Record<BtnVariant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 disabled:bg-gray-400',
  accent: 'bg-lime text-brand-950 hover:brightness-95 disabled:bg-gray-300',
  secondary: 'bg-white text-brand-900 border-2 border-brand-300 hover:bg-brand-50 hover:border-brand-400',
  danger: 'bg-white text-red-700 border-2 border-red-200 hover:bg-red-50 hover:border-red-300',
  /** The final button of something that cannot be taken back */
  destroy: 'bg-red-700 text-white hover:bg-red-800 disabled:bg-gray-400',
  line: 'bg-[#06C755] text-white hover:bg-[#05b14c]',
  ghost: 'text-brand-700 underline underline-offset-4 hover:text-brand-900',
}

export function Button({
  variant = 'primary',
  full,
  loading,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; full?: boolean; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors disabled:cursor-not-allowed',
        variant !== 'ghost' && 'min-h-12 px-5 py-2.5',
        btn[variant],
        full && 'w-full',
        className,
      )}
    >
      {loading && <Spinner />}
      {children}
    </button>
  )
}

export function Spinner() {
  return <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
}

export function Field({
  label,
  hint,
  error,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; error?: string | null }) {
  return (
    <label className="block">
      <span className="mb-1 block font-medium text-gray-900">{label}</span>
      <input
        {...rest}
        className={cx(
          'block w-full min-h-12 rounded-xl border-2 bg-white px-3.5 py-2.5 text-base text-gray-900 outline-none',
          'border-brand-300 hover:border-brand-400 focus:border-brand-700 focus:ring-2 focus:ring-brand-500/30',
          error && 'border-red-600',
          rest.className,
        )}
      />
      {hint && !error && <span className="mt-1 block text-sm text-gray-700">{hint}</span>}
      {error && <span className="mt-1 block text-sm font-medium text-red-700">{error}</span>}
    </label>
  )
}

export function Select({ label, hint, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-medium text-gray-900">{label}</span>
      <select
        {...rest}
        className="block w-full min-h-12 rounded-xl border-2 border-brand-300 bg-white px-3 py-2.5 text-base hover:border-brand-400 focus:border-brand-700"
      >
        {children}
      </select>
      {hint && <span className="mt-1 block text-sm text-gray-700">{hint}</span>}
    </label>
  )
}

export function Card({ title, children, className }: { title?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-2xl border-2 border-line bg-white p-4 shadow-sm sm:p-5', className)}>
      {title && <h2 className="mb-3 text-lg font-bold text-gray-900">{title}</h2>}
      {children}
    </section>
  )
}

export function Alert({ kind = 'info', children }: { kind?: 'info' | 'success' | 'error' | 'warning'; children: ReactNode }) {
  const styles = {
    info: 'bg-brand-50 border-brand-200 text-brand-950',
    success: 'bg-green-50 border-green-200 text-green-950',
    error: 'bg-red-50 border-red-200 text-red-950',
    warning: 'bg-amber-50 border-amber-200 text-amber-950',
  }
  const icons = { info: Info, success: CircleCheck, error: CircleAlert, warning: TriangleAlert }
  const iconColor = { info: 'text-brand-700', success: 'text-green-700', error: 'text-red-700', warning: 'text-amber-700' }
  const Icon = icons[kind]
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={cx('flex items-start gap-2.5 rounded-xl border-2 px-4 py-3', styles[kind])}>
      <Icon className={cx('mt-0.5 size-5 shrink-0', iconColor[kind])} aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

export function Badge({ children, tone = 'gray' }: { children: ReactNode; tone?: 'gray' | 'green' | 'amber' | 'red' | 'blue' }) {
  const tones = {
    gray: 'bg-gray-100 text-gray-900 border-gray-200',
    green: 'bg-green-50 text-green-900 border-green-200',
    amber: 'bg-amber-50 text-amber-900 border-amber-200',
    red: 'bg-red-50 text-red-900 border-red-200',
    blue: 'bg-brand-50 text-brand-900 border-brand-200',
  }
  return <span className={cx('inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-sm font-medium', tones[tone])}>{children}</span>
}

export function PageTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-5">
      <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">{children}</h1>
      {sub && <p className="mt-1 text-gray-700">{sub}</p>}
    </div>
  )
}

export function Divider({ label }: { label: string }) {
  return (
    <div className="my-5 flex items-center gap-3 text-sm text-gray-700">
      <span className="h-0.5 flex-1 bg-line" />
      {label}
      <span className="h-0.5 flex-1 bg-line" />
    </div>
  )
}

export { cx }
