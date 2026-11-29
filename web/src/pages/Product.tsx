import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowUpRight, Info, Star } from 'lucide-react'
import PriceChart from '../components/PriceChart'
import ChipDelta from '../components/ChipDelta'
import ProductCard from '../components/ProductCard'
import type { Product as ProductModel } from '../lib/data'
import { isAtHistoricalMin } from '../lib/data'
import {
  formatDate,
  formatDayMonth,
  formatNumber,
  formatPct,
  formatPrice,
  formatSignedPrice,
  plural,
} from '../lib/format'
import { HREFS } from '../lib/router'
import { MILESTONES } from '../lib/milestones'

interface ProductProps {
  product: ProductModel | null
  series: [string, number][]
  products: ProductModel[]
  favorites: Set<string>
  isFavorite: boolean
  backLabel: string
  onToggleFavorite: () => void
  onToggleFavoriteProduct: (sku: string) => void
  onOpenProduct: (sku: string) => void
  onBack: () => void
}

export default function Product({
  product,
  series,
  products,
  favorites,
  isFavorite,
  backLabel,
  onToggleFavorite,
  onToggleFavoriteProduct,
  onOpenProduct,
  onBack,
}: ProductProps) {
  const [showPvpr, setShowPvpr] = useState(false)
  const sku = product?.sku ?? ''

  useEffect(() => {
    setShowPvpr(false)
  }, [sku])

  if (!product) {
    return (
      <div className="page">
        <div className="container">
          <button type="button" className="back-link" onClick={onBack}>
            <ArrowLeft size={14} strokeWidth={1.7} aria-hidden="true" /> {backLabel}
          </button>
          <div className="empty">
            <p className="eyebrow">404 · SKU no encontrado</p>
            <h1>Ese PC no está en el histórico.</h1>
            <p>
              Puede que el enlace esté mal escrito o que el producto nunca se haya capturado.
              Vuelve al catálogo para ver los equipos disponibles.
            </p>
            <div className="empty__actions">
              <a className="btn btn--primary" href={HREFS.catalog}>
                Ir al catálogo
                <ArrowUpRight size={16} strokeWidth={1.7} aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const points: [string, number][] =
    series.length > 0
      ? series
      : product.currentPrice !== null && product.lastSeen
        ? [[product.lastSeen, product.currentPrice]]
        : []
  const atMin = isAtHistoricalMin(product)
  const priceText = formatPrice(product.currentPrice, 'detalle')
  const comma = priceText.lastIndexOf(',')
  const priceInt = comma >= 0 ? priceText.slice(0, comma) : priceText
  const priceDec = comma >= 0 ? priceText.slice(comma) : ''
  const totalAbs =
    product.firstPrice !== null && product.currentPrice !== null
      ? product.currentPrice - product.firstPrice
      : null
  const totalPct =
    totalAbs !== null && product.firstPrice ? (totalAbs / product.firstPrice) * 100 : null

  const ordered = [...points].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const historyRows = ordered
    .map(([date, value], index) => {
      const previous = index > 0 ? ordered[index - 1][1] : null
      const pct = previous !== null && previous !== 0 ? ((value - previous) / previous) * 100 : null
      return { date, value, pct }
    })
    .reverse()

  const price = product.currentPrice
  const candidates = products
    .filter((item) => item.sku !== product.sku && !item.isDiscontinued && item.currentPrice !== null)
    .map((item) => ({
      product: item,
      score:
        (item.cpuFamily === product.cpuFamily ? 3 : 0) +
        (item.attributes.marca === product.attributes.marca ? 1 : 0),
      diff: price !== null ? Math.abs((item.currentPrice as number) - price) : 0,
    }))
  const preferred = candidates.filter((item) => item.score > 0)
  const similar = (preferred.length ? preferred : candidates)
    .sort((a, b) => b.score - a.score || a.diff - b.diff)
    .slice(0, 3)
    .map((item) => item.product)

  return (
    <div className="page product">
      <div className="container">
        <button type="button" className="back-link" onClick={onBack}>
          <ArrowLeft size={14} strokeWidth={1.7} aria-hidden="true" /> {backLabel}
        </button>

        <header className="product-head">
          <div>
            <div className="product-head__eyebrow">
              <span className="eyebrow">
                {product.attributes.marca || 'Sobremesa'} · {product.cpuFamily} · SKU{' '}
                {product.sku}
              </span>
              {product.isNew && <span className="badge badge--new" data-micro="true">Nuevo</span>}
              {atMin && <span className="badge badge--min" data-micro="true">Mín. histórico</span>}
              {product.isDiscontinued && <span className="badge badge--gone" data-micro="true">Descatalogado</span>}
            </div>
            <h1>{product.name}</h1>
            <p className="product-head__availability">
              <Info size={14} strokeWidth={1.7} aria-hidden="true" />
              {product.isDiscontinued
                ? product.lastSeen
                  ? `Dejó de aparecer en el catálogo. Última observación: ${formatDate(
                      product.lastSeen
                    )}.`
                  : 'Dejó de aparecer en el catálogo.'
                : product.availabilityShort || 'Disponibilidad sin dato en el último scrape.'}
            </p>
          </div>

          <div className="product-price">
            <span className="product-price__label">
              {product.isDiscontinued ? 'Último precio observado' : 'Precio actual'}
            </span>
            <strong className="product-price__value">
              <span className="product-price__int">{priceInt}</span>
              {priceDec && <span className="product-price__dec">{priceDec}</span>}
            </strong>
            <div className="product-price__row">
              {product.pvpr !== null && (
                <span className="product-price__pvpr">PVPR {formatPrice(product.pvpr, 'detalle')}</span>
              )}
              {product.pvpr !== null && product.discountPvpr !== null && product.discountPvpr > 0 && (
                <span className="product-price__discount">
                  · {formatPct(-product.discountPvpr)}
                </span>
              )}
              {product.deltaPct !== null && product.deltaPct !== 0 && (
                <ChipDelta pct={product.deltaPct} abs={product.deltaAbs} />
              )}
            </div>
            <div className="product-price__actions">
              <button
                type="button"
                className={`btn btn--secondary btn--md${isFavorite ? ' is-on' : ''}`}
                aria-pressed={isFavorite}
                onClick={onToggleFavorite}
              >
                <Star
                  size={16}
                  strokeWidth={1.6}
                  fill={isFavorite ? 'currentColor' : 'none'}
                  aria-hidden="true"
                />
                {isFavorite ? 'En favoritos' : 'Guardar'}
              </button>
              {product.url && (
                <a
                  className="btn btn--primary btn--md"
                  href={product.url}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Ver en PcComponentes
                  <ArrowUpRight size={16} strokeWidth={1.7} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        </header>

        <div className="product-layout">
          <div>
            <div className="chart-panel">
              <div className="chart-panel__head">
                <div>
                  <p className="chart-panel__title">Evolución del precio</p>
                  <p className="chart-panel__meta">
                    {product.numDiasHistorial}{' '}
                    {plural(product.numDiasHistorial, 'observación', 'observaciones')}
                    {product.firstSeen
                      ? ` · desde ${formatDayMonth(product.firstSeen)}`
                      : ''}
                  </p>
                </div>
                <div className="chart-panel__tools">
                  {product.pvpr !== null && (
                    <button
                      type="button"
                      className="pvpr-switch"
                      role="switch"
                      aria-checked={showPvpr}
                      onClick={() => setShowPvpr((current) => !current)}
                    >
                      <span>PVPR</span>
                      <span className="switch" aria-checked={showPvpr} aria-hidden="true">
                        <span className="switch__thumb" />
                      </span>
                    </button>
                  )}
                  <div className="legend" aria-hidden="true">
                    <span className="legend__key">
                      <span className="legend__swatch legend__swatch--line" /> Precio
                    </span>
                  </div>
                </div>
              </div>
              <PriceChart
                points={points}
                pvpr={showPvpr ? product.pvpr : null}
                milestones={MILESTONES}
                futureDays={7}
                height={380}
                chartLabel={`Evolución del precio de ${product.shortName}`}
                emptyLabel="Sin observaciones de precio"
              />
            </div>

            <div className="stats-strip">
              <div className="stat">
                <span className="stat__key">Mínimo histórico</span>
                <span className="stat__value">{formatPrice(product.minPriceHistorico)}</span>
                <span className="stat__note">
                  {atMin ? 'Precio actual en mínimo' : 'Mejor precio registrado'}
                </span>
              </div>
              <div className="stat">
                <span className="stat__key">Máximo histórico</span>
                <span className="stat__value">{formatPrice(product.maxPriceHistorico)}</span>
                <span className="stat__note">Precio más alto observado</span>
              </div>
              <div className="stat">
                <span className="stat__key">Variación total</span>
                <span className="stat__value">
                  {totalAbs === null ? '—' : formatSignedPrice(totalAbs)}
                </span>
                <span className="stat__note">
                  {totalPct === null ? 'Sin primer precio' : `${formatPct(totalPct)} desde el inicio`}
                </span>
              </div>
              <div className="stat">
                <span className="stat__key">Días observados</span>
                <span className="stat__value">{formatNumber(product.numDiasHistorial)}</span>
                <span className="stat__note">
                  {product.firstSeen ? `desde ${formatDayMonth(product.firstSeen)}` : '—'}
                </span>
              </div>
            </div>
          </div>

          <aside>
            <div className="facts">
              <div className="facts__head">
                <h3>Ficha técnica</h3>
              </div>
              {[
                ['Procesador', product.attributes.cpu || 'Sin dato'],
                ['Memoria RAM', product.attributes.ram || 'Sin dato'],
                ['Almacenamiento', product.attributes.ssd || 'Sin dato'],
                ['Marca', product.attributes.marca || 'Sin dato'],
                [
                  'Disponibilidad',
                  product.isDiscontinued
                    ? 'Descatalogado'
                    : product.availabilityShort || 'Sin dato',
                ],
              ].map(([key, value]) => (
                <div className="facts__row" key={key}>
                  <span className="facts__key">{key}</span>
                  <span className="facts__value">{value}</span>
                </div>
              ))}
            </div>

            <div className="product-note">
              <Info size={16} strokeWidth={1.7} aria-hidden="true" />
              <p>
                El precio mostrado es el último observado en PcComponentes, con IVA incluido.
                {product.isDiscontinued
                  ? ' El producto ya no aparece en el catálogo: su histórico se conserva para no falsear comparativas.'
                  : ' Si el producto lleva días sin cambiar, el histórico lo refleja tal cual: no se inventan variaciones.'}
              </p>
            </div>
          </aside>
        </div>

        <section className="detail-section" aria-labelledby="historial-title">
          <div className="detail-section__head">
            <h3 id="historial-title">Historial</h3>
            <span className="mono-label">
              {formatNumber(historyRows.length)}{' '}
              {plural(historyRows.length, 'registro', 'registros')}
            </span>
          </div>
          {historyRows.length > 0 ? (
            <div className="history-table-wrap">
              <table className="history-table">
                <thead>
                  <tr>
                    <th scope="col">Fecha</th>
                    <th scope="col">Precio</th>
                    <th scope="col">Variación</th>
                  </tr>
                </thead>
                <tbody>
                  {historyRows.map((row, index) => (
                    <tr key={`${row.date}-${index}`}>
                      <td>{formatDate(row.date)}</td>
                      <td className="history-table__price">{formatPrice(row.value)}</td>
                      <td>
                        {row.pct === null ? (
                          <span className="history-table__flat">—</span>
                        ) : (
                          <span
                            className={`history-table__delta ${
                              row.pct < 0 ? 'is-down' : row.pct > 0 ? 'is-up' : 'is-flat'
                            }`}
                          >
                            {formatPct(row.pct)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="detail-section__empty">
              Todavía no hay observaciones de precio para este PC.
            </p>
          )}
        </section>

        {similar.length > 0 && (
          <section className="detail-section" aria-labelledby="similares-title">
            <div className="detail-section__head">
              <h3 id="similares-title">PCs parecidos</h3>
              <span className="mono-label">Mismo perfil de hardware</span>
            </div>
            <div className="product-grid product-grid--similar">
              {similar.map((item) => (
                <ProductCard
                  key={item.sku}
                  product={item}
                  isFavorite={favorites.has(item.sku)}
                  onToggleFavorite={onToggleFavoriteProduct}
                  onOpen={() => onOpenProduct(item.sku)}
                />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
