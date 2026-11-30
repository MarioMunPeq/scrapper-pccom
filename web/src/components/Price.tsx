import { formatPrice, splitPrice } from '../lib/format'

interface PriceProps {
  value: number | null | undefined
  /** "card" 28/32, "detail" 72/1 (móvil 48/1) o heredado del contexto. */
  size?: 'card' | 'detail' | 'inherit'
  /** "60" en tarjeta/detalle/KPI, "80" en tablas y filas de Movimientos. */
  cents?: '60' | '80'
  /** Omite los céntimos cuando el precio es entero ("1.669 €"). */
  smart?: boolean
  className?: string
}

/**
 * Precio con céntimos siempre visibles: parte entera en Geist 500 al tamaño
 * del contexto y ",xx €" en text-2 al 60 % (o 80 % en tablas y movimientos),
 * alineado a la línea base.
 */
export default function Price({
  value,
  size = 'inherit',
  cents = '60',
  smart = false,
  className = '',
}: PriceProps) {
  const valid = value !== null && value !== undefined && Number.isFinite(value)
  const whole = valid && Math.round((value as number) * 100) % 100 === 0
  const parts = valid && !(smart && whole) ? splitPrice(value) : null
  const classes = `price price--${size} price--cents-${cents}${className ? ` ${className}` : ''}`
  if (!valid) {
    return (
      <span className={classes} data-price="true">
        —
      </span>
    )
  }
  if (!parts) {
    return (
      <span className={classes} data-price="true">
        <span className="price__int">{formatPrice(value, 'kpi')}</span>
      </span>
    )
  }
  return (
    <span className={classes} data-price="true">
      <span className="price__int">{parts.int}</span>
      <span className="price__dec" data-micro="true">
        {parts.dec}
      </span>
    </span>
  )
}
