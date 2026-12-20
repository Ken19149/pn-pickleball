import { Hono } from 'hono'
import { z } from 'zod'
import {
  DEFAULT_PAGES,
  DEFAULT_TEXTS,
  LOCALES,
  allowedPlaceholders,
  isPageSlug,
  placeholdersOf,
  type AdminPageDto,
  type AdminTextOverride,
  type Locale,
  type PageSlug,
  type TextKey,
} from '@pnpb/shared'
import { prisma } from '../db.ts'
import { audit } from '../lib/audit.ts'
import { ApiError, readBody } from '../lib/errors.ts'
import { requestInfo } from '../lib/request-info.ts'
import { reloadTextOverrides } from '../lib/texts.ts'
import { currentUser, requirePermission, requireUser, type AppEnv } from '../middleware.ts'

const isKey = (k: string): k is TextKey => DEFAULT_TEXTS.th[k as TextKey] != null

async function names(ids: (string | null)[]) {
  const users = await prisma.user.findMany({ where: { id: { in: ids.filter((x): x is string => !!x) } }, select: { id: true, name: true } })
  return (id: string | null) => users.find((u) => u.id === id)?.name ?? null
}

async function overrides(): Promise<AdminTextOverride[]> {
  const rows = await prisma.textOverride.findMany({ orderBy: [{ key: 'asc' }, { locale: 'asc' }] })
  const nameOf = await names(rows.map((r) => r.updatedBy))
  return rows
    .filter((r) => isKey(r.key) && (LOCALES as readonly string[]).includes(r.locale))
    .map((r) => ({ locale: r.locale as Locale, key: r.key as TextKey, value: r.value, updatedAt: r.updatedAt.toISOString(), updatedBy: nameOf(r.updatedBy) }))
}

async function pageDto(slug: PageSlug): Promise<AdminPageDto> {
  const rows = await prisma.page.findMany({ where: { slug } })
  const nameOf = await names(rows.map((r) => r.updatedBy))
  const pages = Object.fromEntries(
    LOCALES.map((l) => {
      const r = rows.find((x) => x.locale === l)
      return [l, r ? { title: r.title, body: r.body, saved: true, updatedAt: r.updatedAt.toISOString(), updatedBy: nameOf(r.updatedBy) } : { ...DEFAULT_PAGES[slug][l], saved: false, updatedAt: null, updatedBy: null }]
    }),
  ) as AdminPageDto['pages']
  return { slug, pages }
}

const slugParam = (s: string) => {
  if (!isPageSlug(s)) throw new ApiError(404, 'NOT_FOUND')
  return s
}

/** Office / admin: UI texts and content pages (SPEC §11). */
export const adminContentRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .use(requirePermission('content.manage'))

  // ---------------------------------------------------------------- texts
  .get('/texts', async (c) => c.json({ overrides: await overrides() }))

  /** Change one text in one language; null (or the shipped text) goes back to the default. */
  .put('/texts', async (c) => {
    const actor = currentUser(c)
    const body = await readBody(c, z.object({ locale: z.enum(LOCALES), key: z.string().max(100), value: z.string().max(2000).nullable() }))
    if (!isKey(body.key)) throw new ApiError(404, 'NOT_FOUND')
    const key = body.key
    const value = body.value?.trim() ? body.value.replace(/^\s+|\s+$/g, '') : null
    if (value) {
      // A {placeholder} the code does not fill would show as it is.
      const allowed = allowedPlaceholders(key)
      const unknown = placeholdersOf(value).filter((p) => !allowed.includes(p))
      if (unknown.length) throw new ApiError(400, 'VALIDATION', 'Unknown placeholder', { unknown, allowed })
    }
    const where = { locale_key: { locale: body.locale, key } }
    const before = await prisma.textOverride.findUnique({ where })
    const reset = !value || value === DEFAULT_TEXTS[body.locale][key]
    if (reset) await prisma.textOverride.deleteMany({ where: { locale: body.locale, key } })
    else await prisma.textOverride.upsert({ where, create: { locale: body.locale, key, value, updatedBy: actor.id }, update: { value, updatedBy: actor.id } })
    await reloadTextOverrides()
    await audit({
      actorId: actor.id,
      action: reset ? 'text.reset' : 'text.update',
      entity: 'text',
      entityId: `${body.locale}:${key}`,
      before: { value: before?.value ?? null },
      after: { value: reset ? null : value },
      ip: requestInfo(c.req.raw.headers).ip,
    })
    return c.json({ overrides: await overrides() })
  })

  // ---------------------------------------------------------------- pages
  .get('/pages/:slug', async (c) => c.json(await pageDto(slugParam(c.req.param('slug')))))

  .put('/pages/:slug/:locale', async (c) => {
    const actor = currentUser(c)
    const slug = slugParam(c.req.param('slug'))
    const locale = z.enum(LOCALES).safeParse(c.req.param('locale'))
    if (!locale.success) throw new ApiError(404, 'NOT_FOUND')
    const body = await readBody(c, z.object({ title: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(50_000) }))
    const where = { slug_locale: { slug, locale: locale.data } }
    const before = await prisma.page.findUnique({ where })
    await prisma.page.upsert({ where, create: { slug, locale: locale.data, ...body, updatedBy: actor.id }, update: { ...body, updatedBy: actor.id } })
    await audit({
      actorId: actor.id,
      action: 'page.update',
      entity: 'page',
      entityId: `${slug}:${locale.data}`,
      before: before ? { title: before.title, body: before.body } : { draft: true },
      after: body,
      ip: requestInfo(c.req.raw.headers).ip,
    })
    return c.json(await pageDto(slug))
  })

  /** Back to the draft shipped with the system (English / Chinese then show the Thai page if it was saved). */
  .delete('/pages/:slug/:locale', async (c) => {
    const actor = currentUser(c)
    const slug = slugParam(c.req.param('slug'))
    const locale = z.enum(LOCALES).safeParse(c.req.param('locale'))
    if (!locale.success) throw new ApiError(404, 'NOT_FOUND')
    const before = await prisma.page.findUnique({ where: { slug_locale: { slug, locale: locale.data } } })
    if (before) {
      await prisma.page.delete({ where: { slug_locale: { slug, locale: locale.data } } })
      await audit({ actorId: actor.id, action: 'page.reset', entity: 'page', entityId: `${slug}:${locale.data}`, before: { title: before.title, body: before.body }, ip: requestInfo(c.req.raw.headers).ip })
    }
    return c.json(await pageDto(slug))
  })
