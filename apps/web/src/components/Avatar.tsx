import { useState } from 'react'
import { cx } from './ui.tsx'

/** Profile picture (from LINE), or the first letter of the name when there is none. */
export function Avatar({ name, image, className }: { name: string; image: string | null; className?: string }) {
  const [broken, setBroken] = useState(false)
  if (image && !broken) {
    return <img src={image} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className={cx('shrink-0 rounded-full bg-brand-100 object-cover', className)} />
  }
  return (
    <span aria-hidden className={cx('flex shrink-0 items-center justify-center rounded-full bg-brand-100 font-display font-bold text-brand-800', className)}>
      {[...name.trim()][0]?.toUpperCase() ?? '?'}
    </span>
  )
}
