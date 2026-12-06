import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowLeftRight, ArrowUpRight, Info, Star } from 'lucide-react'
import PriceChart from '../components/PriceChart'
import ChipDelta from '../components/ChipDelta'
import Price from '../components/Price'
import PvprLine from '../components/PvprLine'
import ProductCard from '../components/ProductCard'
import type { Product as ProductModel } from '../lib/data'
import { isAtHistoricalMin, isSignificantMovement } from '../lib/data'
import {
  dayNumber,
  daysBetween,
  formatDate,
  formatDayMonth,
  formatDayMonthNumeric,
  formatDayMonthYear,
  formatGapRange,
  formatNumber,
  formatPercent,
  formatPrice,
  formatSignedPrice,
  isoFromDay,
  plural,
} from '../lib/format'
import { catalogHref, HREFS } from '../lib/router'
import { useCompare } from '../lib/compare'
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

type HistoryRow =
  | {
      kind: 'price'
      date: string
      value: number
      deltaAbs: number | null
      pct: number | null
      pvprPct: number | null
      availability: string
    }
  | { kind: 'gap'; label: string }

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
  const [showAllHistory, setShowAllHistory] = useState(false)
  const { isSelected, isFull, toggle: toggleCompare } = useCompare()
  const inCompare = product ? isSelected(product.sku) : false
  const compareDisabled = Boolean(product) && isFull && !inCompare
  const [isMobileHistory, setIsMobileHistory] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches
  )
  const sku = product?.sku ?? ''

  useEffect(() => {
    setShowPvpr(false)
    setShowAllHistory(false)
  }, [sku])

  useEffect(() => {
    const query = window.matchMedia('(max-width: 639px)')
    const update = () => setIsMobileHistory(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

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
  const totalAbs =
    product.firstPrice !== null && product.currentPrice !== null
      ? product.currentPrice - product.firstPrice
      : null
  const totalPct =
    totalAbs !== null && product.firstPrice ? (totalAbs / product.firstPrice) * 100 : null
  const firstObservation = product.prevDate === null || product.deltaHabitualPct === null
  const prevLabel = product.prevDate ? formatDayMonthNumeric(product.prevDate) : null
  const flatSince = product.sameSince || product.firstSeen
  const flatText = flatSince ? `Mismo precio desde ${formatDayMonth(flatSince)}` : 'Mismo precio'
  const hasHabitualMovement =
    product.deltaHabitual !== null &&
    product.deltaHabitualPct !== null &&
    isSignificantMovement(product.deltaHabitual, product.deltaHabitualPct)
  const habitualPctText =
    product.deltaHabitualPct === 0
      ? '0,0 %'
      : formatPercent(product.deltaHabitualPct, 'signed', product.deltaHabitual)
  const pvprPct =
    product.pvpr !== null && product.discountPvpr !== null && product.discountPvpr > 0
      ? -product.discountPvpr
      : null

  const ordered = [...points].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const historyRows: HistoryRow[] = []
  for (let index = 0; index < ordered.length; index += 1) {
    const [date, value] = ordered[index]
    const previous = index > 0 ? ordered[index - 1] : null
    if (previous) {
      const missing = daysBetween(previous[0], date)
      if (missing > 1) {
        const from = isoFromDay(dayNumber(previous[0]) + 1)
        const to = isoFromDay(dayNumber(date) - 1)
        historyRows.push({ kind: 'gap', label: `Sin datos del ${formatGapRange(from, to)}` })
      }
    }
    historyRows.push({
      kind: 'price',
      date,
      value,
      deltaAbs: previous ? value - previous[1] : null,
      pct: previous && previous[1] ? ((value - previous[1]) / previous[1]) * 100 : null,
      pvprPct:
        product.pvpr !== null && product.pvpr > 0
          ? ((value - product.pvpr) / product.pvpr) * 100
          : null,
      availability: product.availabilityShort || 'Sin dato',
    })
  }
  historyRows.reverse()
  const recordCount = historyRows.filter((row) => row.kind === 'price').length

  // En móvil se muestran las 10 observaciones más recientes, conservando los
  // huecos que caen entre ellas; "Ver todo" revela el resto.
  const visibleHistoryRows: HistoryRow[] = []
  if (isMobileHistory && !showAllHistory) {
    let priceCount = 0
    for (const row of historyRows) {
      if (row.kind === 'price') {
        if (priceCount === 10) break
        priceCount += 1
      }
      visibleHistoryRows.push(row)
    }
  } else {
    visibleHistoryRows.push(...historyRows)
  }

  const price = product.currentPrice
  const withinPrice = (value: number | null) =>
    price !== null && price > 0 && value !== null && Math.abs(value - price) / price <= 0.15
  const candidates = products
    .filter((item) => item.sku !== product.sku && !item.isDiscontinued && item.currentPrice !== null)
    .map((item) => ({
      product: item,
      diff: price !== null ? Math.abs((item.currentPrice as number) - price) : 0,
    }))
  const sameProfile = candidates
    .filter(
      (item) =>
        item.product.cpuFamily === product.cpuFamily &&
        item.product.attributes.ram === product.attributes.ram &&
        withinPrice(item.product.currentPrice)
    )
    .sort((a, b) => a.diff - b.diff)
  let similar = sameProfile.slice(0, 3).map((item) => item.product)
  let similarRule: 'profile' | 'hardware-price' =
    sameProfile.length >= 3 ? 'profile' : 'hardware-price'
  if (similar.length < 3) {
    const chosen = new Set(similar.map((item) => item.sku))
    const fill = candidates
      .filter(
        (item) =>
          item.product.cpuFamily === product.cpuFamily &&
          withinPrice(item.product.currentPrice) &&
          !chosen.has(item.product.sku)
      )
      .sort((a, b) => a.diff - b.diff)
    similar = [...similar, ...fill.map((item) => item.product)].slice(0, 3)
    if (!similar.length) similarRule = 'profile'
  }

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
                {product.attributes.marca ? (
                  <a href={catalogHref({ brand: [product.attributes.marca] })}>
                    {product.attributes.marca}
                  </a>
                ) : (
                  'Sobremesa'
                )}{' '}
                ·{' '}
                {product.cpuFamily && product.cpuFamily !== 'Otros' ? (
                  <a href={catalogHref({ cpu: [product.cpuFamily] })}>{product.cpuFamily}</a>
                ) : (
                  product.cpuFamily || 'CPU sin dato'
                )}{' '}
                · SKU {product.sku}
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
            <Price value={product.currentPrice} size="detail" className="product-price__value" />
            <div className="product-price__movement">
              {firstObservation ? (
                <span className="product-price__first">Primera observación</span>
              ) : (
                <ChipDelta pct={product.deltaPct} abs={product.deltaAbs} vs={prevLabel} />
              )}
            </div>
            <div className="product-price__pvpr-line">
              <PvprLine pvpr={product.pvpr} pct={pvprPct} />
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
              <button
                type="button"
                className={`btn btn--secondary btn--md${inCompare ? ' is-on' : ''}`}
                aria-pressed={inCompare}
                aria-label={`${inCompare ? 'Quitar' : 'Añadir'} ${product.name} a la comparación`}
                title={compareDisabled ? 'Máximo 4 PCs' : undefined}
                disabled={compareDisabled}
                onClick={() => toggleCompare(product.sku)}
              >
                <ArrowLeftRight size={16} strokeWidth={1.6} aria-hidden="true" />
                Comparar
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

            <div className="stats-strip">
              <div className="stat">
                <span className="stat__key">Mínimo histórico</span>
                <span className="stat__value">
                  <Price value={product.minPriceHistorico} />
                </span>
                <span className="stat__note">
                  {atMin ? 'Precio actual en mínimo' : 'Mejor precio registrado'}
                </span>
              </div>
              <div className="stat">
                <span className="stat__key">Máximo histórico</span>
                <span className="stat__value">
                  <Price value={product.maxPriceHistorico} />
                </span>
                <span className="stat__note">Precio más alto observado</span>
              </div>
              <div className="stat">
                <span className="stat__key">Variación total</span>
                <span className="stat__value">
                  {totalAbs === null ? '—' : formatSignedPrice(totalAbs, 0)}
                </span>
                <span className="stat__note">
                  {totalPct === null ? 'Sin primer precio' : `${formatPercent(totalPct)} desde el inicio`}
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
          </aside>
        </div>

        <section className="detail-section" aria-labelledby="historial-title">
          <div className="detail-section__head">
            <h3 id="historial-title">Historial</h3>
            <span className="mono-label">
              {formatNumber(recordCount)} {plural(recordCount, 'registro', 'registros')}
            </span>
          </div>
          {recordCount > 0 ? (
            <>
              {isMobileHistory ? (
                <div className="history-list">
                  {visibleHistoryRows.map((row, index) =>
                    row.kind === 'gap' ? (
                      <div className="history-list__gap" key={`gap-${row.label}`}>
                        {row.label}
                      </div>
                    ) : (
                      <div
                        className={`history-list__row${index === 0 ? ' is-latest' : ''}`}
                        key={`${row.date}-${index}`}
                      >
                        <div className="history-list__left">
                          <span className="history-list__date">{formatDayMonthYear(row.date)}</span>
                          <span className="history-list__availability">{row.availability}</span>
                        </div>
                        <div className="history-list__right">
                          <span className="history-list__price">
                            <Price value={row.value} />
                          </span>
                          {row.deltaAbs === null ? (
                            <span className="history-list__flat">Primera observación</span>
                          ) : isSignificantMovement(row.deltaAbs, row.pct) ? (
                            <ChipDelta pct={row.pct} abs={row.deltaAbs} />
                          ) : (
                            <span className="history-list__flat">Sin cambios</span>
                          )}
                        </div>
                      </div>
                    )
                  )}
                  {recordCount > 10 && !showAllHistory && (
                    <button
                      type="button"
                      className="btn btn--secondary btn--md history-list__more"
                      onClick={() => setShowAllHistory(true)}
                    >
                      Ver todo ({formatNumber(recordCount)})
                    </button>
                  )}
                </div>
              ) : (
                <div className="history-table-wrap">
                  <table className="history-table">
                    <colgroup>
                      <col style={{ width: '18%' }} />
                      <col style={{ width: '18%' }} />
                      <col style={{ width: '16%' }} />
                      <col style={{ width: '20%' }} />
                      <col style={{ width: '28%' }} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th scope="col">Fecha</th>
                        <th scope="col">Precio</th>
                        <th scope="col">Variación</th>
                        <th scope="col">vs PVPR</th>
                        <th scope="col">Disponibilidad</th>
                      </tr>
                    </thead>
                    <tbody>
                      {historyRows.map((row, index) =>
                        row.kind === 'gap' ? (
                          <tr className="history-table__gap" key={`gap-${row.label}`}>
                            <td colSpan={5}>{row.label}</td>
                          </tr>
                        ) : (
                          <tr
                            className={index === 0 ? 'is-latest' : undefined}
                            key={`${row.date}-${index}`}
                          >
                            <td>{formatDate(row.date)}</td>
                            <td className="history-table__price">
                              <Price value={row.value} cents="80" />
                            </td>
                            <td>
                              {row.pct === null ? (
                                <span className="history-table__flat">—</span>
                              ) : (
                                <span
                                  className={`history-table__delta ${
                                    row.pct < 0 ? 'is-down' : row.pct > 0 ? 'is-up' : 'is-flat'
                                  }`}
                                >
                                  {formatPercent(row.pct)}
                                </span>
                              )}
                            </td>
                            <td className="history-table__pvpr">
                              {row.pvprPct === null ? '—' : formatPercent(row.pvprPct)}
                            </td>
                            <td>{row.availability}</td>
                          </tr>
                        )
                      )}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="history-note">
                El precio mostrado es el último observado en PcComponentes, con IVA incluido.
                {product.isDiscontinued
                  ? ' El producto ya no aparece en el catálogo: su histórico se conserva para no falsear comparativas.'
                  : ' Si el producto lleva días sin cambiar, el histórico lo refleja tal cual: no se inventan variaciones.'}
              </p>
            </>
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
