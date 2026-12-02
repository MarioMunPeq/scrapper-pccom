import { formatPrice, formatSignedPrice } from '../lib/format'
import { productHref } from '../lib/router'
import ChipDelta from './ChipDelta'
import type { AnalysisMovement } from '../lib/analysis'

interface MovimientosProps {
  items: AnalysisMovement[]
  baselineLabel: string
  emptyLabel: string
  onOpenProduct: (sku: string) => void
  label: string
}

/** Lista de movimientos del análisis: base → precio actual, % y €. */
export default function Movimientos({
  items,
  baselineLabel,
  emptyLabel,
  onOpenProduct,
  label,
}: MovimientosProps) {
  if (!items.length) return <p className="movements__empty">{emptyLabel}</p>

  return (
    <div className="movements__list" aria-label={label}>
      {items.map((item, index) => {
        const direction = item.changePct < 0 ? 'down' : item.changePct > 0 ? 'up' : 'flat'
        return (
          <a
            key={item.sku}
            className="movement"
            href={productHref(item.sku)}
            onClick={() => onOpenProduct(item.sku)}
          >
            <span className="movement__pos">{String(index + 1).padStart(2, '0')}</span>
            <span className="movement__body">
              <span className="movement__name">{item.shortName || item.name}</span>
              <span className="movement__meta">
                <span>{item.brand}</span>
                <span aria-hidden="true">·</span>
                <span>base {baselineLabel}</span>
              </span>
            </span>
            <span className="movement__flow">
              <span className="movement__old">{formatPrice(item.basePrice, 'detalle')}</span>
              <span className="movement__arrow" aria-hidden="true">
                →
              </span>
              <span className="movement__new">{formatPrice(item.price, 'detalle')}</span>
            </span>
            <span className="movement__chip">
              <ChipDelta pct={item.changePct} abs={item.deltaAbs} />
              <span className={`movement__delta movement__delta--${direction}`}>
                {formatSignedPrice(item.deltaAbs, 2)}
              </span>
            </span>
          </a>
        )
      })}
    </div>
  )
}
