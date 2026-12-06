import { isSignificantMovement } from '../lib/data'
import { formatPercent, formatSignedPrice } from '../lib/format'

interface ChipDeltaProps {
  pct: number | null | undefined
  abs?: number | null
  title?: string
  className?: string
  /** Fecha del scrape anterior: "27/11" para "▾ −7,7 % vs 27/11". */
  vs?: string | null
  /** Texto adicional tras el porcentaje; sustituye al "vs {vs}" por defecto. */
  suffix?: string | null
  /**
   * Texto plano cuando no hay movimiento significativo. Si se omite se usa
   * "Mismo precio"; nunca se dibuja una caja para el estado plano.
   */
  flatText?: string | null
}

function DeltaGlyph({ direction }: { direction: 'down' | 'up' }) {
  return (
    <svg
      className="chip-delta__glyph"
      width="8"
      height="8"
      viewBox="0 0 8 8"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d={direction === 'down' ? 'M0.5 2.5 L7.5 2.5 L4 6.5 Z' : 'M0.5 5.5 L7.5 5.5 L4 1.5 Z'}
        fill="currentColor"
      />
    </svg>
  )
}

export default function ChipDelta({
  pct,
  abs,
  title,
  className = '',
  vs = null,
  suffix = null,
  flatText = null,
}: ChipDeltaProps) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return null

  const hasAbs = abs !== null && abs !== undefined && Number.isFinite(abs)
  // Los valores por debajo del umbral son ruido: se muestran en neutro.
  const significant = hasAbs
    ? isSignificantMovement(abs, pct)
    : pct !== 0
  const direction = pct < 0 ? 'down' : pct > 0 ? 'up' : 'flat'
  const flat = !significant || direction === 'flat'

  if (flat) {
    return (
      <span
        className={`movement-flat${className ? ` ${className}` : ''}`}
        data-delta-abs={hasAbs ? abs : undefined}
        data-flat="true"
      >
        {flatText || 'Mismo precio'}
      </span>
    )
  }

  const computedTitle =
    title ??
    (hasAbs
      ? `${formatSignedPrice(abs, 2)} (${formatPercent(pct, 'abs', abs)})`
      : formatPercent(pct, 'abs', abs))
  return (
    <span
      className={`chip-delta chip-delta--${direction}${className ? ` ${className}` : ''}`}
      title={computedTitle}
      data-delta-abs={hasAbs ? abs : undefined}
    >
      <DeltaGlyph direction={direction as 'down' | 'up'} />
      {formatPercent(pct, 'signed', abs)}
      {suffix ? (
        <span className="chip-delta__vs">{suffix}</span>
      ) : (
        vs && <span className="chip-delta__vs">vs {vs}</span>
      )}
    </span>
  )
}
