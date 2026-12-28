import { useState } from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import type { AuditRow } from '@pnpb/shared'
import { api } from '../../lib/api.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { Button, PageTitle } from '../../components/ui.tsx'
import { ChevronLeft, ChevronRight } from 'lucide-react'

const fmt = (v: unknown) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))

export function AuditList({ rows }: { rows: AuditRow[] }) {
  const { t } = useI18n()
  const f = useFormat()
  if (!rows.length) return <p className="text-gray-700">{t('common.none')}</p>
  return (
    <ul className="divide-y-2 divide-gray-200">
      {rows.map((r) => (
        <li key={r.id} className="py-2.5">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <span className="font-medium">{f.dateTime(r.at)}</span>
            <code className="rounded bg-gray-100 px-1.5 [overflow-wrap:anywhere]">{r.action}</code>
            <span className="text-gray-800">
              {r.actor ? <Link className="underline" to={`/admin/users/${r.actor.id}`}>{r.actor.name} ({r.actor.shortId})</Link> : t('admin.audit.system')}
            </span>
          </div>
          {(r.before != null || r.after != null || r.entity) && (
            <div className="mt-1 break-all text-sm text-gray-700">
              {r.entity === 'user' && r.entityId ? <Link className="underline" to={`/admin/users/${r.entityId}`}>{r.entity}</Link> : r.entity}
              {r.entity !== 'user' && r.entityId ? ` ${r.entityId}` : ''} {fmt(r.before)}
              {r.after != null ? ` → ${fmt(r.after)}` : ''}
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}

export function Audit() {
  const { t } = useI18n()
  const [page, setPage] = useState(1)
  const { data } = useQuery({
    queryKey: ['admin', 'audit', 'all', page],
    queryFn: () => api<{ total: number; pageSize: number; rows: AuditRow[] }>(`/api/admin/audit?page=${page}`),
    placeholderData: (p) => p,
  })
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  return (
    <div>
      <PageTitle sub={t('admin.audit.sub')}>{t('admin.nav.audit')}</PageTitle>
      <div className="rounded-2xl border-2 border-line bg-white px-4">{data && <AuditList rows={data.rows} />}</div>
      <div className="mt-4 flex items-center gap-3">
        <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="previous page"><ChevronLeft className="size-5" aria-hidden /></Button>
        <span>{page} / {pages}</span>
        <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="next page"><ChevronRight className="size-5" aria-hidden /></Button>
      </div>
    </div>
  )
}
