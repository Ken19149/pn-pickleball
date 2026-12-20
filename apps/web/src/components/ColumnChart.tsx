import { useId, useState, type ReactNode } from 'react'
import { cx } from './ui.tsx'

/**
 * Columns for one series (one colour: brand blue, 3:1+ on white). Bars at most 24 px wide
 * with a 4 px rounded top, hairline gridlines, a value on the cap only where asked, and a
 * tooltip on hover and keyboard focus. A table view carries every value without hovering.
 */
export type Column = {
  key: string
  /** Under the column (may be two lines); empty = no label for this one */
  label?: ReactNode
  value: number
  /** Printed on the cap when `capLabel` is true */
  capLabel?: boolean
  /** Shown instead of a bar (e.g. "Closed") */
  empty?: string
  /** Tooltip / table: first line is the value, then details */
  tip: string[]
  /** Accessible name of the column */
  name: string
}

/** 0, then 3–4 round steps up to at least `max` (whole steps for counts). */
function ticks(max: number, integer = false): number[] {
  if (max <= 0) return [0, 1]
  const raw = max / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = Math.max(integer ? 1 : 0, [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw && (!integer || Number.isInteger(s)))!)
  const top = Math.ceil(max / step) * step
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step)
}

export function ColumnChart({
  columns,
  format,
  height = 160,
  tableHead,
  showTable,
  edgeLabels,
  max,
  integer,
}: {
  columns: Column[]
  /** Axis and cap numbers */
  format: (n: number) => string
  height?: number
  /** Column headers of the table view: [what, value] */
  tableHead: [string, string]
  showTable: string
  /** Instead of a label under every column: one at the start and one at the end */
  edgeLabels?: [ReactNode, ReactNode]
  /** Fixed top of the scale (e.g. 100 for percentages) instead of the largest value */
  max?: number
  /** Whole-number steps on the axis */
  integer?: boolean
}) {
  const [table, setTable] = useState(false)
  const tipId = useId()
  const t = ticks(max ?? Math.max(...columns.map((c) => c.value), 0), integer)
  const top = t[t.length - 1]!
  const compact = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}K` : format(n))

  return (
    <div>
      <div className="flex gap-2">
        {/* y axis */}
        <div className="relative shrink-0 text-right text-xs text-gray-700 tabular-nums" style={{ height }} aria-hidden>
          {t.map((v) => (
            <span key={v} className="absolute right-0 whitespace-nowrap" style={{ bottom: `${(v / top) * 100}%`, transform: 'translateY(50%)' }}>{compact(v)}</span>
          ))}
          <span className="invisible block whitespace-nowrap">{compact(top)}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative" style={{ height }}>
            {/* gridlines */}
            {t.map((v) => (
              <div key={v} className={cx('absolute inset-x-0 h-px', v === 0 ? 'bg-gray-400' : 'bg-gray-200')} style={{ bottom: `${(v / top) * 100}%` }} aria-hidden />
            ))}
            <ul className="absolute inset-0 flex items-end" role="list">
              {columns.map((c, i) => (
                <li key={c.key} className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end px-px outline-none" tabIndex={0} aria-label={c.name} aria-describedby={`${tipId}-${c.key}`}>
                  {c.empty ? (
                    <span className="mb-1 text-xs text-gray-700 [writing-mode:vertical-rl] sm:[writing-mode:horizontal-tb]">{c.empty}</span>
                  ) : (
                    <>
                      {c.capLabel && <span className="mb-0.5 whitespace-nowrap text-xs font-semibold text-gray-900 tabular-nums">{format(c.value)}</span>}
                      <span
                        className="block w-full max-w-6 rounded-t bg-brand-700 transition-colors group-hover:bg-brand-500 group-focus-visible:bg-brand-500"
                        style={{ height: `${(c.value / top) * 100}%`, minHeight: c.value > 0 ? 2 : 0 }}
                        aria-hidden
                      />
                    </>
                  )}
                  {/* tooltip */}
                  <span
                    id={`${tipId}-${c.key}`}
                    role="tooltip"
                    className={cx(
                      'pointer-events-none absolute bottom-full z-10 mb-1 hidden w-max max-w-48 rounded-lg bg-brand-950 px-2.5 py-1.5 text-left text-sm text-white shadow-lg group-hover:block group-focus-visible:block',
                      // keep it on screen: open towards the middle of the chart
                      i < columns.length / 3 ? 'left-0' : i >= (columns.length * 2) / 3 ? 'right-0' : 'left-1/2 -translate-x-1/2',
                    )}
                    
                  >
                    <span className="block font-bold">{c.tip[0]}</span>
                    {c.tip.slice(1).map((l) => <span key={l} className="block text-white/85">{l}</span>)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          {edgeLabels ? (
            <div className="mt-1 flex justify-between gap-2 text-xs text-gray-700" aria-hidden>
              <span>{edgeLabels[0]}</span>
              <span>{edgeLabels[1]}</span>
            </div>
          ) : (
            <div className="mt-1 flex" aria-hidden>
              {columns.map((c) => (
                <span key={c.key} className="min-w-0 flex-1 text-center text-xs leading-tight text-gray-700">{c.label}</span>
              ))}
            </div>
          )}
        </div>
      </div>
      <button type="button" className="mt-3 text-sm font-medium text-brand-700 underline underline-offset-4" aria-expanded={table} onClick={() => setTable(!table)}>
        {showTable}
      </button>
      {table && (
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="border-b-2 border-line text-left">
              <th className="py-1 font-semibold">{tableHead[0]}</th>
              <th className="py-1 text-right font-semibold">{tableHead[1]}</th>
            </tr>
          </thead>
          <tbody>
            {columns.map((c) => (
              <tr key={c.key} className="border-b border-line">
                <td className="py-1">{c.name}</td>
                <td className="py-1 text-right tabular-nums">{c.empty ?? c.tip.join(' · ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
