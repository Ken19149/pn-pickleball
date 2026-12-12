import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import type { TicketDto, TicketGiftDto } from '@pnpb/shared'
import { api } from '../lib/api.ts'
import { useMyTickets } from '../lib/booking.ts'
import { errorKey } from '../lib/errors.ts'
import { useFormat, useI18n } from '../lib/i18n.tsx'
import { queryClient } from '../lib/queries.ts'
import { Alert, Badge, Button, Card, PageTitle } from '../components/ui.tsx'
import { BackLink } from '../components/BackLink.tsx'
import { CalendarPlus, Copy, Gift, Send, Ticket, X } from 'lucide-react'
import { Loading } from './Book.tsx'
import { RequireLogin } from './Bookings.tsx'

export function Tickets() {
  return (
    <RequireLogin>
      <TicketsInner />
    </RequireLogin>
  )
}

function TicketsInner() {
  const { t } = useI18n()
  const { data, isLoading, error } = useMyTickets()
  if (isLoading) return <Loading />
  if (error) return <Alert kind="error">{t(errorKey(error))}</Alert>
  const active = (data ?? []).filter((x) => x.status === 'active')
  const old = (data ?? []).filter((x) => x.status !== 'active')
  return (
    <div className="flex flex-col gap-5">
      <BackLink to="/bookings">{t('bookings.title')}</BackLink>
      <PageTitle sub={t('tickets.sub')}>{t('tickets.title')}</PageTitle>
      {active.length ? active.map((x) => <TicketCard key={x.id} ticket={x} />) : <p className="text-gray-700">{t('tickets.empty')}</p>}
      {old.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-bold text-brand-950">{t('tickets.used')}</h2>
          {old.map((x) => (
            <TicketCard key={x.id} ticket={x} />
          ))}
        </section>
      )}
    </div>
  )
}

function TicketCard({ ticket: x }: { ticket: TicketDto }) {
  const { t } = useI18n()
  const f = useFormat()
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const active = x.status === 'active'

  async function gift(on: boolean) {
    setBusy(on ? 'gift' : 'ungift')
    setMsg(null)
    try {
      await api(`/api/me/tickets/${x.id}/gift`, { method: on ? 'POST' : 'DELETE' })
      await queryClient.invalidateQueries({ queryKey: ['my-tickets'] })
    } catch (err) {
      setMsg(t(errorKey(err)))
    } finally {
      setBusy(null)
    }
  }
  const shareText = x.giftUrl ? `${t('tickets.shareText', { hours: x.remainingHours })}\n${x.giftUrl}` : ''

  return (
    <Card className={active ? '' : 'opacity-75'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-mono text-lg font-bold">
          <Ticket className="size-5 text-brand-700" aria-hidden /> {x.code}
        </span>
        <Badge tone={active ? 'green' : 'gray'}>{t(`tickets.status.${x.status}`)}</Badge>
      </div>
      <p className="mt-3 font-display text-3xl font-bold text-brand-950">
        {t('tickets.hoursLeft', { hours: x.remainingHours })}
        {x.remainingHours !== x.hours && <span className="ml-2 text-base font-medium text-gray-700">{t('tickets.ofHours', { hours: x.hours })}</span>}
      </p>
      <p className="text-gray-800">{t('tickets.worth', { amount: f.baht(x.remainingValue) })}</p>
      <p className="mt-1 text-sm text-gray-700">
        {x.gifted ? t('tickets.received') : x.sourceCode ? t('tickets.from', { code: x.sourceCode }) : null}
        {' · '}
        {x.expiresAt ? t('tickets.expires', { when: f.dateTime(x.expiresAt) }) : t('tickets.noExpiry')}
      </p>

      {active && (
        <div className="mt-4 flex flex-col gap-2">
          <Link to={`/book?ticket=${x.id}`} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-lime px-4 font-display text-lg font-bold text-brand-950">
            <CalendarPlus className="size-5 shrink-0" aria-hidden /> {t('tickets.book')}
          </Link>
          {x.giftUrl ? (
            <div className="flex flex-col gap-2 rounded-xl border-2 border-brand-200 bg-brand-50 p-3">
              <p className="font-semibold text-brand-950">{t('tickets.giftReady')}</p>
              <p className="break-all font-mono text-sm text-gray-800">{x.giftUrl}</p>
              <div className="flex flex-wrap gap-2">
                <a
                  href={`https://line.me/R/share?text=${encodeURIComponent(shareText)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-[#06C755] px-4 font-semibold text-white"
                >
                  <Send className="size-5 shrink-0" aria-hidden /> {t('tickets.shareLine')}
                </a>
                <Button
                  variant="secondary"
                  className="flex-1"
                  onClick={() => {
                    void navigator.clipboard?.writeText(x.giftUrl!).then(() => setCopied(true))
                  }}
                >
                  <Copy className="size-5 shrink-0" aria-hidden /> {copied ? t('common.copied') : t('common.copy')}
                </Button>
              </div>
              <p className="text-sm text-gray-700">{t('tickets.giftHint')}</p>
              <Button variant="ghost" loading={busy === 'ungift'} onClick={() => void gift(false)} className="self-start">
                <X className="size-4" aria-hidden /> {t('tickets.giftCancel')}
              </Button>
            </div>
          ) : (
            <Button variant="secondary" full loading={busy === 'gift'} disabled={x.inUse} onClick={() => void gift(true)}>
              <Gift className="size-5 shrink-0" aria-hidden /> {t('tickets.give')}
            </Button>
          )}
          {x.inUse && <p className="text-sm text-gray-700">{t('tickets.inUse')}</p>}
        </div>
      )}
      {msg && <div className="mt-3"><Alert kind="error">{msg}</Alert></div>}
    </Card>
  )
}

/** /tickets/gift/:token — a friend's ticket, to accept. */
export function TicketGift() {
  return (
    <RequireLogin>
      <TicketGiftInner />
    </RequireLogin>
  )
}

function TicketGiftInner() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const { token = '' } = useParams()
  const { data, isLoading, error } = useQuery({ queryKey: ['ticket-gift', token], queryFn: () => api<TicketGiftDto>(`/api/me/tickets/gift/${token}`), retry: false })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  if (isLoading) return <Loading />
  if (error || !data) return <Alert kind="error">{t(errorKey(error))}</Alert>

  async function accept() {
    setBusy(true)
    setMsg(null)
    try {
      await api(`/api/me/tickets/gift/${token}`, { method: 'POST' })
      await queryClient.invalidateQueries({ queryKey: ['my-tickets'] })
      navigate('/tickets')
    } catch (err) {
      setMsg(t(errorKey(err)))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4">
      <div className="rounded-3xl border-2 border-lime-200 bg-lime-light/40 p-5 text-center shadow-md">
        <div className="mx-auto mb-2 flex size-16 items-center justify-center rounded-full bg-lime text-brand-950" aria-hidden>
          <Gift className="size-9" />
        </div>
        <h1 className="text-2xl font-bold text-brand-950">{t('tickets.giftTitle', { name: data.from })}</h1>
        <p className="mt-2 font-display text-3xl font-bold text-brand-950">{t('tickets.hoursLeft', { hours: data.remainingHours })}</p>
        <p className="font-mono text-gray-800">{data.code}</p>
      </div>
      {data.own ? (
        <Alert kind="info">{t('tickets.giftOwn')}</Alert>
      ) : data.status !== 'active' ? (
        <Alert kind="warning">{t('error.TICKET_UNAVAILABLE')}</Alert>
      ) : (
        <Button variant="accent" full loading={busy} onClick={() => void accept()} className="font-display text-lg">
          {t('tickets.accept')}
        </Button>
      )}
      {msg && <Alert kind="error">{msg}</Alert>}
    </div>
  )
}
