import { serve } from '@hono/node-server'
import { app } from './app.ts'
import { prisma } from './db.ts'
import { env } from './env.ts'
import { startTextSync } from './lib/texts.ts'

await startTextSync()

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`pnpb-api (${env.PNPB_ENV}, ${env.APP_VERSION}) listening on :${info.port}`)
})

function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`)
  server.close(async () => {
    await prisma.$disconnect()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
