import { useQuery } from '@tanstack/react-query'
import { LOCALE_LABELS, type PageDto, type PageSlug } from '@pnpb/shared'
import { api } from '../lib/api.ts'
import { errorKey } from '../lib/errors.ts'
import { useFormat, useI18n } from '../lib/i18n.tsx'
import { Alert, Card, PageTitle } from '../components/ui.tsx'
import { Markdown } from '../components/Markdown.tsx'
import { Loading } from './Book.tsx'

/** Rules, privacy policy and terms: edited by staff per language (Staff area → Pages). */
export function ContentPage({ slug }: { slug: PageSlug }) {
  const { t, locale } = useI18n()
  const f = useFormat()
  const { data, error } = useQuery({ queryKey: ['page', slug, locale], queryFn: () => api<PageDto>(`/api/public/pages/${slug}?locale=${locale}`) })
  if (error) return <Alert kind="error">{t(errorKey(error))}</Alert>
  if (!data) return <Loading />
  return (
    <article className="flex flex-col gap-4">
      <PageTitle>{data.title}</PageTitle>
      {data.shownLocale !== locale && <Alert kind="info">{t('page.onlyIn', { lang: LOCALE_LABELS[data.shownLocale] })}</Alert>}
      <Card>
        <Markdown source={data.body} />
      </Card>
      {data.updatedAt && <p className="text-sm text-gray-700">{t('page.updated', { date: f.dateTime(data.updatedAt) })}</p>}
    </article>
  )
}
