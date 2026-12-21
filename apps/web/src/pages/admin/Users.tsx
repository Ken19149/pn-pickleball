import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { ROLES, type AdminUserRow, type AuditRow, type LoginEventDto, type Role } from '@pnpb/shared'
import { api } from '../../lib/api.ts'
import { errorKey } from '../../lib/errors.ts'
import { useFormat, useI18n } from '../../lib/i18n.tsx'
import { queryClient, useMe } from '../../lib/queries.ts'
import { LoginHistory } from '../../components/LoginHistory.tsx'
import { useStepUp } from '../../components/StepUp.tsx'
import { Alert, Badge, Button, Card, Field, PageTitle, Select, cx } from '../../components/ui.tsx'
import { AuditList } from './Audit.tsx'
import { MemberBookings } from './Bookings.tsx'
import { CalendarPlus, Check, Star } from 'lucide-react'
import { BackLink } from '../../components/BackLink.tsx'

const roleTone = (r: Role) => (r === 'admin' ? 'red' : r === 'office' ? 'amber' : r === 'operator' ? 'blue' : 'gray')

export function Users() {
  const { t } = useI18n()
  const [q, setQ] = useState('')
  const [role, setRole] = useState<Role | ''>('')
  const { data, isFetching } = useQuery({
    queryKey: ['admin', 'users', q, role],
    queryFn: () => api<{ total: number; users: AdminUserRow[] }>(`/api/admin/users?q=${encodeURIComponent(q)}&role=${role}`),
    placeholderData: (prev) => prev,
  })
  return (
    <div>
      <PageTitle>{t('admin.nav.users')}</PageTitle>
      <div className="mb-4 flex flex-col gap-3">
        <Field label={t('admin.users.search')} value={q} onChange={(e) => setQ(e.target.value)} hint={t('admin.users.searchHint')} type="search" />
        <div className="flex flex-wrap gap-2" role="group">
          {(['', ...ROLES] as const).map((r) => (
            <button
              key={r || 'all'}
              onClick={() => setRole(r)}
              aria-pressed={role === r}
              className={cx('min-h-10 rounded-full border-2 px-3', role === r ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-300 bg-white')}
            >
              {r ? t(`role.${r}`) : t('common.all')}
            </button>
          ))}
        </div>
      </div>
      <p className="mb-2 text-gray-700">{isFetching ? '…' : t('admin.users.count', { n: data?.total ?? 0 })}</p>
      <ul className="flex flex-col gap-2">
        {data?.users.map((u) => (
          <li key={u.id}>
            <Link to={`/admin/users/${u.id}`} className="block rounded-xl border-2 border-line bg-white p-3 hover:border-brand-400">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-sm text-gray-700">{u.shortId}</span>
                <span className="font-semibold">{u.name}</span>
                <Badge tone={roleTone(u.role)}>{t(`role.${u.role}`)}{u.isOwner && <Star className="size-3.5 fill-current" aria-label={t('admin.users.owner')} />}</Badge>
                {u.status !== 'active' && <Badge tone="red">{t('admin.users.deactivated')}</Badge>}
              </div>
              <div className="mt-1 text-gray-800">{[u.phone, u.email].filter(Boolean).join(' · ') || '—'}</div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function UserDetail() {
  const { id } = useParams()
  const { t } = useI18n()
  const f = useFormat()
  const stepUp = useStepUp()
  const navigate = useNavigate()
  const { data: me } = useMe()
  const key = ['admin', 'user', id]
  const { data, error } = useQuery({
    queryKey: key,
    queryFn: () => api<{ user: AdminUserRow; logins: LoginEventDto[] }>(`/api/admin/users/${id}`),
  })
  const audit = useQuery({
    queryKey: ['admin', 'audit', id],
    queryFn: () => api<{ rows: AuditRow[] }>(`/api/admin/audit?entityId=${id}`),
    enabled: !!me?.permissions.includes('audit.view'),
  })
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [edit, setEdit] = useState<{ name: string; phone: string } | null>(null)

  if (error) return <Alert kind="error">{t(errorKey(error))}</Alert>
  if (!data || !me) return null
  const u = data.user
  const can = (p: string) => me.permissions.includes(p as never)
  const self = u.id === me.id
  const protectedOwner = u.isOwner && !me.isOwner

  async function act(fn: () => Promise<unknown>, okText: string) {
    setMsg(null)
    try {
      await stepUp(fn)
      await queryClient.invalidateQueries({ queryKey: ['admin'] })
      setMsg({ kind: 'success', text: okText })
    } catch (err) {
      setMsg({ kind: 'error', text: t(errorKey(err)) })
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <BackLink to="/admin/users">{t('admin.nav.users')}</BackLink>
      <PageTitle sub={<span className="font-mono">{u.shortId}</span>}>
        {u.name} {u.isOwner && <Badge tone="amber">{t('admin.users.owner')}</Badge>}
      </PageTitle>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {can('customer.edit') && u.status === 'active' && (
        <Link to={`/admin/bookings/new?user=${u.id}`} className="inline-flex min-h-12 items-center gap-2 self-start rounded-xl bg-brand-700 px-5 font-semibold text-white hover:bg-brand-800">
          <CalendarPlus className="size-5" aria-hidden /> {t('staffBook.forMember')}
        </Link>
      )}

      <Card title={t('profile.details')}>
        {edit ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void act(() => api(`/api/admin/users/${u.id}`, { method: 'PATCH', json: { name: edit.name, phone: edit.phone || null } }), t('common.saved')).then(() => setEdit(null))
            }}
          >
            <Field label={t('profile.name')} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required />
            <Field label={t('profile.phone')} value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} type="tel" />
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => setEdit(null)}>{t('common.cancel')}</Button>
              <Button type="submit">{t('common.save')}</Button>
            </div>
          </form>
        ) : (
          <>
            <dl className="grid grid-cols-1 gap-x-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-y-1.5 [&>dt]:mt-2 sm:[&>dt]:mt-0">
              <dt className="text-gray-700">{t('profile.phone')}</dt><dd>{u.phone ?? '—'}</dd>
              <dt className="text-gray-700">{t('auth.email')}</dt><dd className="break-all">{u.email ?? '—'}</dd>
              <dt className="text-gray-700">{t('profile.logins')}</dt><dd>{u.providers.map((p) => (p === 'credential' ? t('auth.email') : p === 'line' ? 'LINE' : p)).join(', ') || '—'}</dd>
              <dt className="text-gray-700">{t('admin.users.joined')}</dt><dd>{f.dateTime(u.createdAt)}</dd>
              <dt className="text-gray-700">{t('twofa.title')}</dt><dd>{u.twoFactorEnabled ? <Check className="size-5 text-green-700" aria-label={t('common.yes')} /> : '—'}</dd>
            </dl>
            {can('customer.edit') && !protectedOwner && (
              <Button variant="secondary" className="mt-4" onClick={() => setEdit({ name: u.name, phone: u.phone ?? '' })}>{t('common.edit')}</Button>
            )}
          </>
        )}
      </Card>

      {can('staff.manage') && !self && !protectedOwner && (
        <Card title={t('admin.users.role')}>
          <Select
            label={t('admin.users.role')}
            value={u.role}
            onChange={(e) => {
              const role = e.target.value
              if (confirm(t('admin.users.roleConfirm', { name: u.name, role: t(`role.${role as Role}`) })))
                void act(() => api(`/api/admin/users/${u.id}/role`, { method: 'PUT', json: { role } }), t('common.saved'))
            }}
          >
            {ROLES.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
          </Select>
          <p className="mt-2 text-sm text-gray-700">{t('admin.users.roleHelp')}</p>
        </Card>
      )}

      {!self && !protectedOwner && (can('user.2fa.reset') || can('user.deactivate') || can('user.delete')) && (
        <Card title={t('admin.users.dangerZone')}>
          <div className="flex flex-col gap-3 sm:flex-row">
            {can('user.2fa.reset') && u.twoFactorEnabled && (
              <Button variant="danger" onClick={() => confirm(t('admin.users.reset2faConfirm')) && act(() => api(`/api/admin/users/${u.id}/2fa/reset`, { method: 'POST' }), t('admin.users.reset2faDone'))}>
                {t('admin.users.reset2fa')}
              </Button>
            )}
            {can('user.deactivate') &&
              (u.status === 'active' ? (
                <Button variant="danger" onClick={() => confirm(t('admin.users.deactivateConfirm')) && act(() => api(`/api/admin/users/${u.id}/status`, { method: 'POST', json: { status: 'deactivated' } }), t('common.saved'))}>
                  {t('admin.users.deactivate')}
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => act(() => api(`/api/admin/users/${u.id}/status`, { method: 'POST', json: { status: 'active' } }), t('common.saved'))}>
                  {t('admin.users.reactivate')}
                </Button>
              ))}
          </div>
          {can('user.delete') && u.role === 'customer' && !u.isOwner && (
            <div className="mt-4 border-t-2 border-line pt-4">
              <p className="mb-2 text-sm text-gray-700">{t('admin.users.deleteHelp')}</p>
              <Button
                variant="danger"
                onClick={async () => {
                  if (!confirm(t('admin.users.deleteConfirm', { name: u.name }))) return
                  setMsg(null)
                  try {
                    await stepUp(() => api(`/api/admin/users/${u.id}`, { method: 'DELETE' }))
                    await queryClient.invalidateQueries({ queryKey: ['admin'] })
                    navigate('/admin/users', { replace: true })
                  } catch (err) {
                    setMsg({ kind: 'error', text: t(errorKey(err)) })
                  }
                }}
              >
                {t('admin.users.delete')}
              </Button>
            </div>
          )}
        </Card>
      )}

      {can('booking.manage') && <MemberBookings userId={u.id} />}
      <Card title={t('profile.history')}><LoginHistory rows={data.logins} /></Card>
      {audit.data && <Card title={t('admin.nav.audit')}><AuditList rows={audit.data.rows} /></Card>}
    </div>
  )
}
