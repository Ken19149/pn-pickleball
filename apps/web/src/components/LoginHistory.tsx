import { describeUserAgent, type LoginEventDto } from '@pnpb/shared'
import { useFormat, useI18n } from '../lib/i18n.tsx'
import { Badge } from './ui.tsx'
import { X } from 'lucide-react'

export function LoginHistory({ rows }: { rows: LoginEventDto[] }) {
  const { t } = useI18n()
  const f = useFormat()
  if (!rows.length) return <p className="text-gray-700">{t('common.none')}</p>
  return (
    <ul className="divide-y-2 divide-gray-200">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2.5">
          <span className="font-medium">{f.dateTime(r.at)}</span>
          <span className="flex flex-wrap items-center gap-2 text-gray-800">
            <Badge tone={r.success ? 'gray' : 'red'}>{r.method}{!r.success && <X className="size-3.5" aria-label="failed" />}</Badge>
            {describeUserAgent(r.userAgent)}
            <span className="text-gray-600">{[r.city, r.country].filter(Boolean).join(', ') || r.ip || ''}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}
