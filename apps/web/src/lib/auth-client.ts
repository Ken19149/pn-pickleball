import { createAuthClient } from 'better-auth/react'
import { API_URL } from './api.ts'

/** Better Auth client: sign-in/up, LINE, password reset. Session cookie lives on the API domain. */
export const authClient = createAuthClient({
  baseURL: API_URL,
  basePath: '/api/auth',
  fetchOptions: { credentials: 'include' },
})
