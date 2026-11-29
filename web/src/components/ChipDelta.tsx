import { formatPercent, formatSignedPrice } from '../lib/format'

interface ChipDeltaProps {
  pct: number | null | undefined
  abs?: number | null
  title?: string
  className?: string
  /** Fecha del scrape anterior: "27/11" para "▾ −7,7 % vs 27/11". */
  vs?: string | null
}

export default function ChipDelta({ pct, abs, title, className = '', vs = null }: ChipDeltaProps) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return null
  const direction = pct < 0 ? 'down' : pct > 0 ? 'up' : 'flat'
  if (direction === 'flat') {
    return (
      <span className={`chip-delta chip-delta--flat${className ? ` ${className}` : ''}`}>
        Sin cambios
      </span>
    )
  }
  const glyph = direction === 'down' ? '▾' : '▴'
  const computedTitle =
    title ??
    (abs !== null && abs !== undefined && Number.isFinite(abs)
      ? `${formatSignedPrice(abs, 2)} (${formatPercent(pct, 'abs')})`
      : formatPercent(pct, 'abs'))
  return (
    <span
      className={`chip-delta chip-delta--${direction}${className ? ` ${className}` : ''}`}
      title={computedTitle}
    >
      <span className="chip-delta__glyph" aria-hidden="true" data-micro="true">
        {glyph}
      </span>
      {formatPercent(pct, 'signed')}
      {vs && <span className="chip-delta__vs">vs {vs}</span>}
    </span>
  )
}
