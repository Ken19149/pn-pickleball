import { QueryClient, useQuery } from '@tanstack/react-query'
import type { Me } from '@pnpb/shared'
import { ApiErr, api, getPublicConfig } from './api.ts'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (n, err) => !(err instanceof ApiErr && err.status >= 400 && err.status < 500) && n < 2,
      refetchOnWindowFocus: false,
    },
  },
})

/** The signed-in user, or null. */
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await api<Me>('/api/me')
      } catch (err) {
        if (err instanceof ApiErr && err.status === 401) return null
        throw err
      }
    },
  })
}

export function usePublicConfig() {
  return useQuery({ queryKey: ['public-config'], queryFn: getPublicConfig, staleTime: 5 * 60_000 })
}

export const refreshMe = () => queryClient.invalidateQueries({ queryKey: ['me'] })
