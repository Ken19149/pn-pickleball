import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { z } from 'zod'
import type { ApiErrorCode } from '@pnpb/shared'

/** Thrown anywhere in a route; app.onError turns it into { error: { code, message } }. */
export class ApiError extends Error {
  constructor(
    public status: ContentfulStatusCode,
    public code: ApiErrorCode,
    message?: string,
    public details?: unknown,
  ) {
    super(message ?? code)
  }
}

export async function readBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  const raw = await c.req.json().catch(() => ({}))
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw new ApiError(400, 'VALIDATION', 'Invalid input', parsed.error.issues)
  return parsed.data
}
