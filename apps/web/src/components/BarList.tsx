import { useId, useState } from 'react'
import { cx } from './ui.tsx'

/**
 * Horizontal bars for one series: a row per item (label · bar · value), so labels never
 * collide, even at 200 % text on a phone. Bars 16 px thick, square at the baseline, 4 px
 * rounded at the end; brand blue. Tooltip on hover and keyboard focus; a table view below.
 */
export type Bar = {
  key: string
  label: string
  value: number
  /** Value printed at the bar end */
  valueLabel?: string
  /** Shown instead of a bar (e.g. "Closed") */
  empty?: string
  /** Tooltip / table: first line is the value, then details */
  tip: string[]
}

export function BarList({ bars, max, tableHead, showTable }: { bars: Bar[]; max?: number; tableHead: [string, string]; showTable: string }) {
  const [table, setTable] = useState(false)
  const id = useId()
  const top = max ?? Math.max(...bars.map((b) => b.value), 1)
  return (
    <div>
      <ul className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1.5" role="list">
        {bars.map((b) => (
          <li key={b.key} className="group relative col-span-3 grid grid-cols-subgrid items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-brand-500" tabIndex={0} aria-describedby={`${id}-${b.key}`}>
            <span className="text-sm whitespace-nowrap text-gray-800 tabular-nums">{b.label}</span>
            {b.empty ? (
              <span className="col-span-2 text-sm text-gray-700">{b.empty}</span>
            ) : (
              <>
                {/* the track: the longest bar fills it; every row shares the value column */}
                <span className="min-w-0">
                  <span
                    className="block h-4 rounded-r bg-brand-700 transition-colors group-hover:bg-brand-500 group-focus-visible:bg-brand-500"
                    style={{ width: `${Math.min(100, (b.value / top) * 100)}%`, minWidth: b.value > 0 ? 2 : 0 }}
                    aria-hidden
                  />
                </span>
                <span className="text-sm font-semibold whitespace-nowrap text-gray-900 tabular-nums">{b.valueLabel ?? ''}</span>
              </>
            )}
            <span
              id={`${id}-${b.key}`}
              role="tooltip"
              className="pointer-events-none absolute bottom-full left-1/4 z-10 mb-1 hidden w-max max-w-56 rounded-lg bg-brand-950 px-2.5 py-1.5 text-sm text-white shadow-lg group-hover:block group-focus-visible:block"
            >
              <span className="block font-bold">{b.tip[0]}</span>
              {b.tip.slice(1).map((l) => <span key={l} className="block text-white/85">{l}</span>)}
            </span>
          </li>
        ))}
      </ul>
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
            {bars.map((b) => (
              <tr key={b.key} className={cx('border-b border-line')}>
                <td className="py-1">{b.label}</td>
                <td className="py-1 text-right tabular-nums">{b.empty ?? b.tip.join(' · ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
