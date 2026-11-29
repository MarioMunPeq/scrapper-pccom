import { splitPrice } from '../lib/format'

interface PriceProps {
  value: number | null | undefined
  /** "card" 28/32, "detail" 72/1 (móvil 48/1) o heredado del contexto. */
  size?: 'card' | 'detail' | 'inherit'
  className?: string
}

/**
 * Precio con céntimos siempre visibles: parte entera en Geist 500 al tamaño
 * del contexto y ",xx €" en text-2 al 60 %, alineado a la línea base.
 */
export default function Price({ value, size = 'inherit', className = '' }: PriceProps) {
  const parts = splitPrice(value)
  const classes = `price price--${size}${className ? ` ${className}` : ''}`
  if (!parts) {
    return (
      <span className={classes} data-price="true">
        —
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
