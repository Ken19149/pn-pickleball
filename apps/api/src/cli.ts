/**
 * Server-side admin commands (run through ./pnpb admin <env> ...):
 *   create-owner <email> <name...>       first administrator (email + password login)
 *   set-role <PN-000123|email> <role> [--owner]
 *   reset-2fa <PN-000123|email>          emergency: lost authenticator and recovery codes
 *   list-staff
 *   delete-user <PN-000123|email>        remove a customer account (e.g. a duplicate) with no paid bookings
 */
import { randomBytes } from 'node:crypto'
import { ROLES, formatShortId, parseShortId, type Role } from '@pnpb/shared'
import { generateRandomString, hashPassword } from 'better-auth/crypto'
import { prisma } from './db.ts'
import { audit } from './lib/audit.ts'
import { removeTwoFactor } from './lib/two-factor.ts'

async function findUser(ref: string) {
  const shortId = parseShortId(ref)
  const user = shortId
    ? await prisma.user.findUnique({ where: { shortId } })
    : await prisma.user.findUnique({ where: { email: ref.toLowerCase() } })
  if (!user) throw new Error(`user not found: ${ref}`)
  return user
}

const show = (u: { shortId: number; name: string; email: string; role: string; isOwner: boolean; status: string }) =>
  `${formatShortId(u.shortId)}  ${u.role}${u.isOwner ? ' (owner)' : ''}  ${u.status}  ${u.name} <${u.email}>`

async function main(argv: string[]) {
  const [cmd, ...args] = argv
  switch (cmd) {
    case 'create-owner': {
      const [email, ...nameParts] = args
      if (!email || !nameParts.length) throw new Error('usage: create-owner <email> <name>')
      if (await prisma.user.findFirst({ where: { isOwner: true } })) throw new Error('an owner already exists (use set-role)')
      const password = randomBytes(12).toString('base64url')
      // Created directly (not via sign-up) so no "confirm your email" message is sent.
      const id = generateRandomString(32)
      const user = await prisma.user.create({
        data: {
          id,
          email: email.toLowerCase(),
          name: nameParts.join(' '),
          role: 'admin',
          isOwner: true,
          emailVerified: true,
          accounts: { create: { id: generateRandomString(32), providerId: 'credential', accountId: id, password: await hashPassword(password) } },
        },
      })
      await audit({ actorId: null, action: 'cli.create-owner', entity: 'user', entityId: user.id, after: { role: 'admin', isOwner: true } })
      console.log(`\nOwner created: ${show(user)}`)
      console.log(`Temporary password (shown once): ${password}`)
      console.log('Sign in, set up 2FA, then change the password with "Forgot password".\n')
      break
    }
    case 'set-role': {
      const [ref, role] = args
      if (!ref || !(ROLES as readonly string[]).includes(role ?? '')) throw new Error(`usage: set-role <user> <${ROLES.join('|')}> [--owner]`)
      const before = await findUser(ref)
      const owner = args.includes('--owner')
      if (owner) await prisma.user.updateMany({ where: { isOwner: true }, data: { isOwner: false } })
      const user = await prisma.user.update({ where: { id: before.id }, data: { role: role as Role, ...(owner ? { isOwner: true } : {}) } })
      await audit({ actorId: null, action: 'cli.set-role', entity: 'user', entityId: user.id, before: { role: before.role, isOwner: before.isOwner }, after: { role, isOwner: user.isOwner } })
      console.log(show(user))
      break
    }
    case 'reset-2fa': {
      const user = await findUser(args[0] ?? '')
      await removeTwoFactor(user.id)
      await audit({ actorId: null, action: 'cli.reset-2fa', entity: 'user', entityId: user.id })
      console.log(`2FA removed for ${show(user)} — they will be asked to set it up again.`)
      break
    }
    case 'list-staff': {
      const users = await prisma.user.findMany({ where: { role: { not: 'customer' } }, orderBy: { shortId: 'asc' } })
      users.forEach((u) => console.log(show(u)))
      if (!users.length) console.log('(no staff yet)')
      break
    }
    case 'delete-user': {
      const user = await findUser(args[0] ?? '')
      if (user.role !== 'customer' || user.isOwner) throw new Error(`only customer accounts can be deleted (${show(user)}); use set-role first`)
      if (await prisma.booking.count({ where: { userId: user.id, paidAt: { not: null } } })) throw new Error('this account has paid bookings; deactivate it instead')
      if (await prisma.ticket.count({ where: { ownerId: user.id } })) throw new Error('this account has tickets; deactivate it instead')
      const providers = (await prisma.account.findMany({ where: { userId: user.id }, select: { providerId: true } })).map((a) => a.providerId)
      await prisma.$transaction([prisma.booking.deleteMany({ where: { userId: user.id } }), prisma.user.delete({ where: { id: user.id } })])
      await audit({ actorId: null, action: 'cli.delete-user', entity: 'user', entityId: user.id, before: { shortId: user.shortId, name: user.name, email: user.email, providers } })
      console.log(`Deleted ${show(user)} (logins: ${providers.join(', ') || 'none'})`)
      break
    }
    default:
      console.log('commands: create-owner <email> <name> | set-role <user> <role> [--owner] | reset-2fa <user> | list-staff | delete-user <user>')
  }
}

main(process.argv.slice(2))
  .catch((err) => {
    console.error(`error: ${err instanceof Error ? err.message : err}`)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
