import { z } from 'zod'
import { ENVIRONMENTS } from '@pnpb/shared'

const schema = z.object({
  PNPB_ENV: z.enum(ENVIRONMENTS).default('dev'),
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().min(1),
  /** Comma-separated list of browser origins allowed to call the API. */
  WEB_ORIGINS: z.string().default('http://localhost:5173'),
  /** Only secret kept on disk; encrypts all other secrets stored in the DB. */
  APP_MASTER_KEY: z.string().min(32),
  APP_VERSION: z.string().default('dev'),
  BETTER_AUTH_SECRET: z.string().min(32),
  /** Public URL of this API (used for OAuth callbacks), e.g. https://api.pnpickleballclub.com */
  PUBLIC_API_URL: z.string().url().default('http://localhost:3000'),
  /** Public URL of the web app, e.g. https://pnpickleballclub.com */
  PUBLIC_WEB_URL: z.string().url().default('http://localhost:5173'),
  BACKUP_DIR: z.string().default('/backups'),
  BACKUP_KEEP_DAILY: z.coerce.number().default(14),
  BACKUP_KEEP_WEEKLY: z.coerce.number().default(8),
})

const parsed = schema.safeParse(process.env)
if (!parsed.success) {
  console.error('Invalid environment variables:', z.prettifyError(parsed.error))
  process.exit(1)
}
export const env = parsed.data
export const webOrigins = env.WEB_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
