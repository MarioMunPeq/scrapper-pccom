import { formatPercent, formatPrice2 } from '../lib/format'

interface PvprLineProps {
  pvpr: number | null
  /** Porcentaje de diferencia frente al PVPR (negativo si está por debajo). */
  pct?: number | null
  className?: string
}

/**
 * Línea de PVPR única para tarjeta y ficha: "PVPR" sin tachar, importe
 * tachado y diferencia (" · −14,1 %"). Bloque alineado a la derecha.
 */
export default function PvprLine({ pvpr, pct = null, className = '' }: PvprLineProps) {
  if (pvpr === null || !Number.isFinite(pvpr)) {
    return (
      <span className={`pvpr-line pvpr-line--empty${className ? ` ${className}` : ''}`}>
        Sin PVPR publicado
      </span>
    )
  }
  return (
    <span className={`pvpr-line${className ? ` ${className}` : ''}`}>
      <span className="pvpr-line__label">PVPR</span>
      <span className="pvpr-line__amount">{formatPrice2(pvpr)}</span>
      {pct !== null && Number.isFinite(pct) && (
        <span className="pvpr-line__pct">· {formatPercent(pct)}</span>
      )}
    </span>
  )
}
