import { useQuery } from '@tanstack/react-query'
import type { BookingDto, BookingInfo, DayAvailability, SlotSelection, TicketDto } from '@pnpb/shared'
import { api } from './api.ts'

export const useBookingInfo = () =>
  useQuery({ queryKey: ['booking-info'], queryFn: () => api<BookingInfo>('/api/public/booking-info'), staleTime: 60_000 })

/** Free / booked grid. When changing a booking, its own hours count as free. */
export const useAvailability = (date: string | null, changeId?: string | null) =>
  useQuery({
    queryKey: ['availability', date, changeId ?? null],
    queryFn: () => api<DayAvailability>(changeId ? `/api/me/bookings/${changeId}/availability?date=${date}` : `/api/public/availability?date=${date}`),
    enabled: !!date,
    staleTime: 15_000,
    refetchInterval: 30_000,
  })

export const useMyTickets = (enabled = true) => useQuery({ queryKey: ['my-tickets'], queryFn: () => api<TicketDto[]>('/api/me/tickets'), enabled })

export const useMyBookings = () => useQuery({ queryKey: ['my-bookings'], queryFn: () => api<BookingDto[]>('/api/me/bookings') })

/** While a PromptPay QR is open, ask every 3 s whether it has been paid. */
export const useBooking = (id: string, enabled = true) =>
  useQuery({
    queryKey: ['booking', id],
    queryFn: () => api<BookingDto>(`/api/me/bookings/${id}`),
    enabled: enabled && !!id,
    refetchInterval: (q) => (q.state.data?.status === 'held' && q.state.data.payment ? 3000 : false),
  })

/** A selected hour plus the price shown when it was tapped. */
export type Picked = SlotSelection & { price: number; basePrice: number }
export const pickKey = (p: SlotSelection) => `${p.courtId}|${p.date}|${p.minute}`

/** Selection survives the login detour (sessionStorage, this tab only). A change has its own. */
const keyOf = (changeId?: string | null) => (changeId ? `pnpb.selection.change.${changeId}` : 'pnpb.selection')
export const loadPicked = (changeId?: string | null): Picked[] => {
  try {
    return JSON.parse(sessionStorage.getItem(keyOf(changeId)) ?? '[]') as Picked[]
  } catch {
    return []
  }
}
export const savePicked = (p: Picked[], changeId?: string | null) => sessionStorage.setItem(keyOf(changeId), JSON.stringify(p))
