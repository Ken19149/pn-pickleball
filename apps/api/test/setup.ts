// Tests run on their own database (pnpb_test) next to the local development one. Never on a server.
import { execFileSync } from 'node:child_process'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../src/generated/prisma/client.ts'

const dev = new URL(process.env.DATABASE_URL ?? '')
if (process.env.PNPB_ENV !== 'dev' || !['localhost', '127.0.0.1'].includes(dev.hostname)) throw new Error('tests only run against the local development database')
const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: dev.href }) })
await admin.$executeRawUnsafe('DROP DATABASE IF EXISTS pnpb_test WITH (FORCE)')
await admin.$executeRawUnsafe('CREATE DATABASE pnpb_test')
await admin.$disconnect()
dev.pathname = '/pnpb_test'
process.env.DATABASE_URL = dev.href
execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], { env: process.env, stdio: 'pipe' })
