import { useQuery } from '@tanstack/react-query'
import type { BookingDto, BookingInfo, DayAvailability, SlotSelection } from '@pnpb/shared'
import { api } from './api.ts'

export const useBookingInfo = () =>
  useQuery({ queryKey: ['booking-info'], queryFn: () => api<BookingInfo>('/api/public/booking-info'), staleTime: 60_000 })

export const useAvailability = (date: string | null) =>
  useQuery({
    queryKey: ['availability', date],
    queryFn: () => api<DayAvailability>(`/api/public/availability?date=${date}`),
    enabled: !!date,
    staleTime: 15_000,
    refetchInterval: 30_000,
  })

export const useMyBookings = () => useQuery({ queryKey: ['my-bookings'], queryFn: () => api<BookingDto[]>('/api/me/bookings') })

/** While a PromptPay QR is open, ask every 3 s whether it has been paid. */
export const useBooking = (id: string) =>
  useQuery({
    queryKey: ['booking', id],
    queryFn: () => api<BookingDto>(`/api/me/bookings/${id}`),
    refetchInterval: (q) => (q.state.data?.status === 'held' && q.state.data.payment ? 3000 : false),
  })

/** A selected hour plus the price shown when it was tapped. */
export type Picked = SlotSelection & { price: number; basePrice: number }
export const pickKey = (p: SlotSelection) => `${p.courtId}|${p.date}|${p.minute}`

/** Selection survives the login detour (sessionStorage, this tab only). */
const KEY = 'pnpb.selection'
export const loadPicked = (): Picked[] => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Picked[]
  } catch {
    return []
  }
}
export const savePicked = (p: Picked[]) => sessionStorage.setItem(KEY, JSON.stringify(p))
