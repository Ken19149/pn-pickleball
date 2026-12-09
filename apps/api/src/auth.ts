import { betterAuth } from 'better-auth'
import { prismaAdapter } from 'better-auth/adapters/prisma'
import { APIError } from 'better-auth/api'
import { PLACEHOLDER_EMAIL_DOMAIN, STAFF_ROLES, describeUserAgent, isLocale, type Role } from '@pnpb/shared'
import { prisma } from './db.ts'
import { env, webOrigins } from './env.ts'
import { renderMail, sendMail } from './lib/mail.ts'
import { requestInfo } from './lib/request-info.ts'
import { getSetting, onSettingChange } from './lib/settings.ts'

/**
 * Better Auth handles users, sessions, email + password and LINE login.
 * LINE keys live in the database (Admin → Integrations), so the auth instance is
 * rebuilt whenever they change.
 */
async function buildAuth() {
  const lineId = await getSetting('line.channelId')
  const lineSecret = await getSetting('line.channelSecret')

  return betterAuth({
    appName: 'PN Pickleball Club',
    baseURL: env.PUBLIC_API_URL,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: webOrigins,
    database: prismaAdapter(prisma, { provider: 'postgresql' }),

    user: {
      additionalFields: {
        // input: false → can never be set by the user through the auth API.
        role: { type: 'string', input: false, defaultValue: 'customer' },
        isOwner: { type: 'boolean', input: false, defaultValue: false },
        status: { type: 'string', input: false, defaultValue: 'active' },
        phone: { type: 'string', required: false, input: true },
        locale: { type: 'string', required: false, input: true, defaultValue: 'th' },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 days (staff 2FA unlock lasts 12 h, see middleware)
      updateAge: 60 * 60 * 24,
      additionalFields: {
        twoFactorVerifiedAt: { type: 'date', required: false, input: false },
      },
    },
    account: {
      accountLinking: {
        enabled: true,
        allowDifferentEmails: true,
        // LINE never says an email is verified, so it must be trusted for a logged-in
        // user to connect LINE in My account. Never merge accounts just because the
        // emails match: a LINE account is only ever added by its owner, on purpose.
        trustedProviders: ['line'],
        disableImplicitLinking: true,
      },
    },

    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      autoSignIn: false,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        const locale = (user as { locale?: string }).locale ?? 'th'
        await sendMail({
          to: user.email,
          ...renderMail({
            locale,
            subjectKey: 'email.reset.subject',
            paragraphs: [{ key: 'email.hello', vars: { name: user.name } }, { key: 'email.reset.body' }],
            button: { key: 'email.reset.button', url },
          }),
        })
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        const locale = (user as { locale?: string }).locale ?? 'th'
        await sendMail({
          to: user.email,
          ...renderMail({
            locale,
            subjectKey: 'email.verify.subject',
            paragraphs: [{ key: 'email.hello', vars: { name: user.name } }, { key: 'email.verify.body' }],
            button: { key: 'email.verify.button', url },
          }),
        })
      },
    },

    socialProviders:
      lineId && lineSecret
        ? {
            line: {
              clientId: lineId,
              clientSecret: lineSecret,
              // LINE only shares an email if the channel has email permission and the
              // user agrees. Better Auth needs one, so use a unique placeholder.
              mapProfileToUser: (profile) => ({
                email: profile.email || `line-${profile.sub}@${PLACEHOLDER_EMAIL_DOMAIN}`,
                emailVerified: false,
              }),
            },
          }
        : {},

    onAPIError: { errorURL: `${env.PUBLIC_WEB_URL}/login` },

    rateLimit: {
      enabled: env.PNPB_ENV !== 'dev',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-up/email': { window: 60, max: 3 },
        '/request-password-reset': { window: 300, max: 3 },
        '/send-verification-email': { window: 300, max: 3 },
      },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip', 'x-forwarded-for'] },
      useSecureCookies: env.PNPB_ENV !== 'dev',
      cookiePrefix: 'pnpb',
    },

    databaseHooks: {
      account: {
        create: {
          // Connecting LINE to an email account: use the LINE picture if there is none yet.
          after: async (account) => {
            if (account.providerId !== 'line') return
            const picture = linePicture(account.idToken)
            if (picture) await prisma.user.updateMany({ where: { id: account.userId, image: null }, data: { image: picture } })
          },
        },
      },
      user: {
        create: {
          before: async (user, ctx) => {
            // Email sign-up sends the language picked on the site. LINE sign-ups don't,
            // so fall back to the phone/browser language.
            const sent = (user as Record<string, unknown>).locale
            const fromSignUpForm = ctx?.path?.startsWith('/sign-up') && isLocale(sent)
            const locale = fromSignUpForm ? sent : localeFromHeader((ctx?.request?.headers ?? ctx?.headers)?.get('accept-language'))
            return { data: { ...user, locale: locale ?? 'th' } }
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const u = await prisma.user.findUnique({ where: { id: session.userId }, select: { status: true } })
            if (u && u.status !== 'active') throw new APIError('FORBIDDEN', { message: 'ACCOUNT_DEACTIVATED' })
          },
          after: async (session, ctx) => {
            const info = requestInfo(ctx?.request?.headers ?? ctx?.headers)
            const method = loginMethod(ctx as Ctx)
            await prisma.loginEvent.create({
              data: { userId: session.userId, method, ip: info.ip ?? session.ipAddress ?? null, userAgent: info.userAgent ?? session.userAgent ?? null, country: info.country, city: info.city },
            })
            await notifyStaffLogin(session.userId, method, info)
            if (method === 'line') await fillLinePicture(session.userId, (ctx?.body as { idToken?: { token?: string } } | undefined)?.idToken?.token)
          },
        },
      },
    },
  })
}

/** No profile picture yet (e.g. LINE connected before pictures were saved): take LINE's. */
async function fillLinePicture(userId: string, liffToken: string | undefined) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { image: true } })
  if (!user || user.image) return
  const account = liffToken ? null : await prisma.account.findFirst({ where: { userId, providerId: 'line' }, select: { idToken: true } })
  const picture = linePicture(liffToken ?? account?.idToken)
  if (picture) await prisma.user.update({ where: { id: userId }, data: { image: picture } })
}

/** `picture` claim of a LINE ID token (already verified by Better Auth). */
function linePicture(idToken: string | null | undefined): string | null {
  try {
    const payload = JSON.parse(Buffer.from(idToken!.split('.')[1]!, 'base64url').toString('utf8')) as { picture?: unknown }
    return typeof payload.picture === 'string' && payload.picture.startsWith('https://') ? payload.picture : null
  } catch {
    return null
  }
}

/** First supported language in an Accept-Language header, e.g. "en-US,en;q=0.9" → en. */
function localeFromHeader(header: string | null | undefined): string | undefined {
  for (const part of (header ?? '').split(',')) {
    const lang = part.split(';')[0]!.trim().slice(0, 2).toLowerCase()
    if (isLocale(lang)) return lang
  }
  return undefined
}

type Ctx = { path?: string; params?: Record<string, string>; body?: unknown } | null | undefined
function loginMethod(ctx: Ctx): string {
  const path = ctx?.path ?? ''
  if (path.startsWith('/callback')) return ctx?.params?.id ?? 'oauth'
  if (path === '/sign-in/social') return String((ctx?.body as { provider?: string })?.provider ?? 'social')
  if (path === '/sign-in/email') return 'email'
  if (path === '/verify-email') return 'email-verify'
  if (path === '/reset-password') return 'password-reset'
  return path.replace(/^\//, '') || 'unknown'
}

/** Security email to staff on every new sign-in (SPEC §10). */
async function notifyStaffLogin(userId: string, method: string, info: ReturnType<typeof requestInfo>) {
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user || !STAFF_ROLES.has(user.role as Role)) return
  const where = [info.city, info.country].filter(Boolean).join(', ') || '—'
  await sendMail({
    to: user.email,
    ...renderMail({
      locale: user.locale,
      subjectKey: 'email.newLogin.subject',
      paragraphs: [
        { key: 'email.hello', vars: { name: user.name } },
        {
          key: 'email.newLogin.body',
          vars: {
            time: new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }),
            method,
            device: describeUserAgent(info.userAgent),
            ip: info.ip ?? '—',
            where,
          },
        },
        { key: 'email.newLogin.notYou' },
      ],
      button: { key: 'email.newLogin.button', url: `${env.PUBLIC_WEB_URL}/forgot-password` },
    }),
  }).catch((err) => console.error('new-login email failed', err))
}

type Auth = Awaited<ReturnType<typeof buildAuth>>
let current: Promise<Auth> | null = null

export function getAuth(): Promise<Auth> {
  current ??= buildAuth()
  return current
}

onSettingChange((key) => {
  if (key.startsWith('line.')) current = null
})
