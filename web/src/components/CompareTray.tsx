import { ArrowLeftRight, X } from 'lucide-react'
import { compareHref } from '../lib/router'
import { useCompare } from '../lib/compare'
import type { Product } from '../lib/data'

interface CompareTrayProps {
  products: Product[]
  hidden: boolean
}

function shortLabel(value: string, max = 22): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

export default function CompareTray({ products, hidden }: CompareTrayProps) {
  const { selected, remove, clear } = useCompare()
  if (hidden || selected.length === 0) return null

  const count = selected.length
  const productFor = (sku: string) => products.find((product) => product.sku === sku) || null
  const enabled = count >= 2

  return (
    <div className="compare-tray" role="region" aria-label="Comparación">
      <span className="compare-tray__count mono">{count} / 4</span>
      <span className="compare-tray__count compare-tray__count--mobile mono">
        {count} {count === 1 ? 'seleccionado' : 'seleccionados'}
      </span>

      <div className="compare-tray__chips">
        {selected.map((sku) => {
          const product = productFor(sku)
          const name = product?.shortName || sku
          return (
            <span className="compare-tray__chip" key={sku}>
              <span className="compare-tray__chip-name">{shortLabel(name)}</span>
              <button
                type="button"
                className="compare-tray__chip-remove"
                aria-label={`Quitar ${name} de la comparación`}
                onClick={() => remove(sku)}
              >
                <X size={12} strokeWidth={2} aria-hidden="true" />
              </button>
            </span>
          )
        })}
      </div>

      <div className="compare-tray__actions">
        <button type="button" className="btn btn--ghost btn--sm" onClick={clear}>
          Vaciar
        </button>
        <button
          type="button"
          className="btn btn--primary btn--md"
          disabled={!enabled}
          onClick={() => {
            if (enabled) window.location.hash = compareHref(selected)
          }}
        >
          <ArrowLeftRight size={16} strokeWidth={1.7} aria-hidden="true" />
          Comparar
        </button>
      </div>

      <span className="visually-hidden" aria-live="polite">
        {count} {count === 1 ? 'PC seleccionado' : 'PCs seleccionados'} para comparar
      </span>
    </div>
  )
}
