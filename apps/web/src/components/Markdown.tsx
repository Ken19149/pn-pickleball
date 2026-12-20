import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router'

/**
 * The small Markdown subset staff use for content pages: ## headings, - and 1. lists,
 * paragraphs, **bold** and [links](url). Builds React elements (never raw HTML), so a
 * page cannot inject scripts. Links: http(s), mailto:, tel:, or a path on this site.
 */
type Block = { type: 'h1' | 'h2' | 'h3' | 'p'; text: string } | { type: 'ul' | 'ol'; items: string[] }

export function parseBlocks(src: string): Block[] {
  const blocks: Block[] = []
  let para: string[] = []
  let list: { type: 'ul' | 'ol'; items: string[] } | null = null
  const flush = () => {
    if (para.length) blocks.push({ type: 'p', text: para.join('\n') })
    if (list) blocks.push(list)
    para = []
    list = null
  }
  for (const raw of src.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd()
    const h = /^(#{1,3})\s+(.*)$/.exec(line)
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line)
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (!line.trim()) flush()
    else if (h) {
      flush()
      blocks.push({ type: (['h1', 'h2', 'h3'] as const)[h[1]!.length - 1]!, text: h[2]! })
    } else if (ul || ol) {
      const type = ul ? 'ul' : 'ol'
      if (para.length || (list && list.type !== type)) flush()
      list ??= { type, items: [] }
      list.items.push((ul ?? ol)![1]!)
    } else if (list && /^\s{2,}\S/.test(raw)) {
      // indented line continues the last list item
      list.items[list.items.length - 1] += `\n${line.trim()}`
    } else {
      if (list) flush()
      para.push(line)
    }
  }
  flush()
  return blocks
}

const SAFE_URL = /^(https?:\/\/|mailto:|tel:|\/(?!\/))/i

/** **bold**, [text](url) and line breaks inside one block. */
function inline(text: string, key = ''): ReactNode[] {
  const out: ReactNode[] = []
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|\n/g
  let last = 0
  let i = 0
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const k = `${key}-${i++}`
    if (m[0] === '\n') out.push(<br key={k} />)
    else if (m[1] != null) out.push(<strong key={k}>{inline(m[1], k)}</strong>)
    else {
      const [label, url] = [m[2]!, m[3]!]
      const cls = 'font-medium text-brand-700 underline underline-offset-4'
      if (!SAFE_URL.test(url)) out.push(<Fragment key={k}>{label}</Fragment>)
      else if (url.startsWith('/')) out.push(<Link key={k} to={url} className={cls}>{label}</Link>)
      else out.push(<a key={k} href={url} className={cls} target={/^https?:/i.test(url) ? '_blank' : undefined} rel="noopener noreferrer">{label}</a>)
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

export function Markdown({ source }: { source: string }) {
  return (
    <div className="flex flex-col gap-3 text-gray-900 [overflow-wrap:anywhere]">
      {parseBlocks(source).map((b, i) => {
        const k = String(i)
        if (b.type === 'h1') return <h2 key={k} className="mt-3 font-display text-2xl font-bold text-brand-950">{inline(b.text, k)}</h2>
        if (b.type === 'h2') return <h2 key={k} className="mt-3 font-display text-xl font-bold text-brand-950">{inline(b.text, k)}</h2>
        if (b.type === 'h3') return <h3 key={k} className="mt-2 text-lg font-bold">{inline(b.text, k)}</h3>
        if (b.type === 'p') return <p key={k} className="leading-relaxed">{inline(b.text, k)}</p>
        if (b.type !== 'ul' && b.type !== 'ol') return null
        const L = b.type
        return (
          <L key={k} className={`flex flex-col gap-1.5 pl-6 leading-relaxed ${b.type === 'ul' ? 'list-disc' : 'list-decimal'}`}>
            {b.items.map((it, j) => <li key={j}>{inline(it, `${k}-${j}`)}</li>)}
          </L>
        )
      })}
    </div>
  )
}
