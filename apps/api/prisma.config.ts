import { existsSync } from 'node:fs'
import { defineConfig } from 'prisma/config'

// Local dev reads apps/api/.env; containers get DATABASE_URL from Docker.
if (existsSync('.env')) process.loadEnvFile('.env')

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // `prisma generate` (e.g. during the Docker build) does not need a real database.
  datasource: { url: process.env.DATABASE_URL ?? 'postgresql://build:build@localhost:5432/build' },
})
