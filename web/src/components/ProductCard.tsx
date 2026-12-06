import { ArrowLeftRight, ArrowUpRight, Star } from 'lucide-react'
import Sparkline from './Sparkline'
import Price from './Price'
import ChipDelta from './ChipDelta'
import PvprLine from './PvprLine'
import {
  formatDayMonth,
  formatDayMonthNumeric,
  formatPrice,
  formatSignedPrice,
} from '../lib/format'
import {
  isAtHistoricalMin,
  isSignificantMovement,
  movementTrend,
  type FavoriteSaved,
  type Product,
} from '../lib/data'
import { productHref } from '../lib/router'
import { useCompare } from '../lib/compare'

interface ProductCardProps {
  product: Product
  isFavorite: boolean
  savedMeta?: FavoriteSaved | null
  onToggleFavorite: (sku: string) => void
  onOpen?: () => void
}

export default function ProductCard({
  product,
  isFavorite,
  savedMeta = null,
  onToggleFavorite,
  onOpen,
}: ProductCardProps) {
  const { isSelected, isFull, toggle: toggleCompare } = useCompare()
  const inCompare = isSelected(product.sku)
  const compareDisabled = isFull && !inCompare
  const atMin = isAtHistoricalMin(product)
  const specs = [
    product.cpuFamily && product.cpuFamily !== 'Otros' ? product.cpuFamily : '',
    product.attributes.ram,
    product.attributes.ssd,
  ].filter(Boolean)
  const brand = product.attributes.marca || 'Sin dato'
  const sparkValues =
    product.sparkline.length > 0
      ? product.sparkline
      : product.currentPrice !== null
        ? [product.currentPrice]
        : []
  const trend = movementTrend(product.deltaHabitual, product.deltaHabitualPct)
  const flatSince = product.sameSince || product.firstSeen
  const flatText = flatSince ? `Mismo precio desde ${formatDayMonth(flatSince)}` : 'Mismo precio'
  const firstObservation = product.prevDate === null || product.deltaHabitualPct === null
  const hasHabitualMovement =
    product.deltaHabitual !== null &&
    product.deltaHabitualPct !== null &&
    isSignificantMovement(product.deltaHabitual, product.deltaHabitualPct)
  const beforeLabel = product.prevDate ? formatDayMonthNumeric(product.prevDate) : null
  const hasBadge = product.isNew || atMin || product.isDiscontinued
  const pvprPct =
    product.pvpr !== null && product.discountPvpr !== null && product.discountPvpr > 0
      ? -product.discountPvpr
      : null
  const savedDiff =
    isFavorite && savedMeta && product.currentPrice !== null
      ? product.currentPrice - savedMeta.price
      : null
  const savedFlat = savedDiff !== null && Math.round(Math.abs(savedDiff) * 100) === 0
  const savedDirection = savedDiff !== null && savedDiff < 0 ? 'down' : 'up'

  return (
    <article className="card" data-card="true" data-sku={product.sku}>
      <div className="card__top">
        <span className="card__brand">{brand}</span>
        <div className="card__top-right">
          {hasBadge && (
            <div className="card__badges">
              {product.isNew && (
                <span className="badge badge--new" data-micro="true">
                  Nuevo
                </span>
              )}
              {atMin && (
                <span className="badge badge--min" data-micro="true">
                  Mín. histórico
                </span>
              )}
              {product.isDiscontinued && (
                <span className="badge badge--gone" data-micro="true">
                  Descatalogado
                </span>
              )}
            </div>
          )}
          <button
            type="button"
            className={`card__fav${isFavorite ? ' is-on' : ''}`}
            aria-pressed={isFavorite}
            aria-label={isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
            data-tooltip={isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              onToggleFavorite(product.sku)
            }}
          >
            <span className="card__fav-glyph">
              <Star size={16} strokeWidth={1.6} fill={isFavorite ? 'currentColor' : 'none'} />
            </span>
          </button>
        </div>
      </div>

      <h3 className="card__title" title={product.name}>
        <a href={productHref(product.sku)} onClick={onOpen}>
          {product.shortName}
        </a>
      </h3>

      {specs.length > 0 && (
        <div className="card__specs">
          {specs.map((spec) => (
            <span key={spec} className="chip-spec">
              {spec}
            </span>
          ))}
        </div>
      )}

      <div className="card__price">
        <div className="card__price-main" data-price-row="1">
          <Price value={product.currentPrice} size="card" />
          <span className="card__spark" aria-hidden="true">
            <Sparkline values={sparkValues} trend={trend} />
          </span>
        </div>

        <div className="card__price-movement" data-price-row="2">
          {firstObservation ? (
            <span className="card__first-observation">Primera observación</span>
          ) : (
            <ChipDelta
              pct={product.deltaHabitualPct}
              abs={product.deltaHabitual}
              vs="habitual"
              flatText={flatText}
            />
          )}
        </div>

        {!firstObservation && hasHabitualMovement && product.prevPrice !== null && (
          <span className="movement-before">
            Antes: {formatPrice(product.prevPrice)} ({beforeLabel})
          </span>
        )}

        <div className="card__price-pvpr" data-price-row="3">
          <PvprLine pvpr={product.pvpr} pct={pvprPct} />
        </div>
      </div>

      {savedDiff !== null && savedMeta && (
        <p className="card__saved">
          {savedFlat ? (
            <>
              Guardado el {formatDayMonth(savedMeta.date)} a {formatPrice(savedMeta.price)} · mismo
              precio
            </>
          ) : (
            <>
              Desde que lo guardaste:{' '}
              <span className={`card__saved-delta is-${savedDirection}`}>
                {savedDirection === 'down' ? '▼' : '▲'} {formatSignedPrice(savedDiff, 2)}
              </span>
            </>
          )}
        </p>
      )}

      <div className="card__foot">
        <span className="card__availability">
          {product.isDiscontinued
            ? product.lastSeen
              ? `Visto por última vez el ${formatDayMonth(product.lastSeen)}`
              : 'Descatalogado'
            : product.availabilityShort || 'Disponibilidad sin dato'}
        </span>
        <button
          type="button"
          className={`card__compare card__compare--foot${inCompare ? ' is-on' : ''}`}
          aria-pressed={inCompare}
          aria-label={`${inCompare ? 'Quitar' : 'Añadir'} ${product.name} a la comparación`}
          data-tooltip={compareDisabled ? 'Máximo 4 PCs' : inCompare ? 'Quitar de la comparación' : 'Comparar'}
          disabled={compareDisabled}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            toggleCompare(product.sku)
          }}
        >
          <span className="card__compare-glyph">
            <ArrowLeftRight size={16} strokeWidth={1.6} aria-hidden="true" />
          </span>
        </button>
        {product.url && (
          <a
            className="card__external"
            href={product.url}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={`Ver ${product.name} en PcComponentes`}
            data-tooltip="Ver en PcComponentes"
            onClick={(event) => event.stopPropagation()}
          >
            <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
          </a>
        )}
      </div>
    </article>
  )
}
