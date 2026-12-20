import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useI18n } from '../lib/i18n.tsx'

/** Native dialog: keeps the focus inside, closes with Esc. Bottom of the screen on phones. */
export function Sheet({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  const { t } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby="sheet-title"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-y-auto rounded-t-3xl bg-white p-0 text-gray-900 backdrop:bg-black/50 sm:m-auto sm:max-w-md sm:rounded-3xl"
    >
      <div className="flex flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 id="sheet-title" className="min-w-0 text-xl font-bold [overflow-wrap:anywhere]">{title}</h2>
          <button onClick={onClose} aria-label={t('staff.close')} className="-m-2 shrink-0 rounded-xl p-2 hover:bg-gray-100"><X className="size-6" aria-hidden /></button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
