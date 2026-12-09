import type { Prisma } from '../generated/prisma/client.ts'
import { prisma } from '../db.ts'

export async function audit(entry: {
  actorId: string | null
  action: string
  entity?: string
  entityId?: string
  before?: unknown
  after?: unknown
  ip?: string | null
}) {
  await prisma.auditLog.create({
    data: {
      actorId: entry.actorId,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId,
      before: entry.before as Prisma.InputJsonValue | undefined,
      after: entry.after as Prisma.InputJsonValue | undefined,
      ip: entry.ip ?? null,
    },
  })
}
