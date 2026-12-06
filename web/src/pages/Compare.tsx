import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  ArrowLeftRight,
  Link as LinkIcon,
  Plus,
  X,
} from 'lucide-react'
import PriceChart, { type PriceChartSeries } from '../components/PriceChart'
import Segmented from '../components/Segmented'
import ChipDelta from '../components/ChipDelta'
import Price from '../components/Price'
import { useCompare } from '../lib/compare'
import { formatIndexValue } from '../lib/analysis'
import {
  formatDayMonth,
  formatDayMonthYear,
  formatPercent,
  formatPrice2,
  formatSignedPrice,
} from '../lib/format'
import { MILESTONES } from '../lib/milestones'
import { compareHref, HREFS, productHref } from '../lib/router'
import type { HistoryMap, Product } from '../lib/data'

interface CompareProps {
  skus: string[]
  products: Product[]
  history: HistoryMap
  catalogBackHref: string
  onOpenProduct: (sku: string) => void
}

function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches
  )
  useEffect(() => {
    const query = window.matchMedia('(max-width: 639px)')
    const update = () => setMobile(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return mobile
}

function capacity(value: string): number | null {
  const match = value.match(/(\d+(?:[.,]\d+)?)\s*(TB|GB)/i)
  if (!match) return null
  const amount = Number(match[1].replace(',', '.'))
  if (!Number.isFinite(amount)) return null
  return match[2].toUpperCase() === 'TB' ? amount * 1024 : amount
}

function bestValues(
  values: (number | null)[],
  mode: 'min' | 'max'
): Set<number> {
  const present = values
    .map((value, index) => ({ value, index }))
    .filter((entry): entry is { value: number; index: number } =>
      entry.value !== null && Number.isFinite(entry.value)
    )
  if (!present.length) return new Set()
  const target =
    mode === 'min'
      ? Math.min(...present.map((entry) => entry.value))
      : Math.max(...present.map((entry) => entry.value))
  const equal = present.every((entry) => Math.abs(entry.value - target) < 0.005)
  if (equal) return new Set()
  return new Set(
    present
      .filter((entry) => Math.abs(entry.value - target) < 0.005)
      .map((entry) => entry.index)
  )
}

function samePriceSince(product: Product, history: HistoryMap): string | null {
  const series = history[product.sku]
  if (!series?.length) return product.firstSeen
  let since = series[0][0]
  for (let index = 1; index < series.length; index += 1) {
    if (Math.abs(series[index][1] - series[index - 1][1]) > 0.005) {
      since = series[index][0]
    }
  }
  return since
}

function shortName(value: string, max = 22): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

export default function Compare({
  skus,
  products,
  history,
  catalogBackHref,
  onOpenProduct,
}: CompareProps) {
  const { remove: removeFromContext } = useCompare()
  const [compared, setCompared] = useState<string[]>(skus)
  const [mode, setMode] = useState<'price' | 'base'>('price')
  const [toast, setToast] = useState(false)
  const toastTimer = useRef<number | null>(null)
  const [reflow, setReflow] = useState(false)
  const reflowTimer = useRef<number | null>(null)
  const isMobile = useIsMobile()
  const skusKey = skus.join(',')

  useEffect(() => {
    setCompared(skus)
  }, [skusKey])

  useEffect(() => {
    return () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
      if (reflowTimer.current !== null) window.clearTimeout(reflowTimer.current)
    }
  }, [])

  const productMap = useMemo(
    () => new Map(products.map((product) => [product.sku, product])),
    [products]
  )
  const selected = useMemo(
    () =>
      compared
        .map((sku) => productMap.get(sku) ?? null)
        .filter((product): product is Product => product !== null)
        .slice(0, 4),
    [compared, productMap]
  )
  const hasMissing = compared.some((sku) => !productMap.has(sku))
  const count = selected.length

  const firstScrape = selected
    .map((product) => history[product.sku]?.[0]?.[0] ?? product.firstSeen)
    .filter((date): date is string => Boolean(date))
    .sort()[0]

  const priceSeries: PriceChartSeries[] = selected.map((product) => ({
    id: product.sku,
    label: product.shortName,
    points: history[product.sku] ?? [],
    pricePoints: history[product.sku] ?? [],
  }))

  const baseSeries = useMemo(() => {
    if (!selected.length) return []
    const series = selected.map((product) => ({
      product,
      points: history[product.sku] ?? [],
    }))
    const dateSets = series.map((item) => new Set(item.points.map(([date]) => date)))
    if (dateSets.some((dates) => dates.size === 0)) return []
    const common = [...dateSets[0]].filter((date) => dateSets.every((dates) => dates.has(date))).sort()
    const baseDate = common[0]
    if (!baseDate) return []
    return series.map((item) => {
      const basePoint = item.points.find(([date]) => date === baseDate)
      const basePrice = basePoint?.[1]
      if (!basePrice) {
        return { id: item.product.sku, label: item.product.shortName, points: [] }
      }
      const points = item.points
        .filter(([date]) => date >= baseDate)
        .map(([date, price]) => [date, (price / basePrice) * 100] as [string, number])
      const pricePoints = item.points.filter(([date]) => date >= baseDate)
      return {
        id: item.product.sku,
        label: item.product.shortName,
        points,
        pricePoints,
      }
    })
  }, [selected, history])

  const chartSeries = mode === 'base' ? baseSeries : priceSeries
  const commonBaseDate = useMemo(() => {
    if (!selected.length) return null
    const dateSets = selected.map(
      (product) => new Set((history[product.sku] ?? []).map(([date]) => date))
    )
    if (dateSets.some((dates) => dates.size === 0)) return null
    return [...dateSets[0]]
      .filter((date) => dateSets.every((dates) => dates.has(date)))
      .sort()[0] ?? null
  }, [selected, history])

  const currentBest = bestValues(
    selected.map((product) => product.currentPrice),
    'min'
  )
  const nearMinValues = selected.map((product) =>
    product.currentPrice !== null && product.minPriceHistorico !== null
      ? Math.max(0, product.currentPrice - product.minPriceHistorico)
      : null
  )
  const nearMinBest = bestValues(nearMinValues, 'min')
  const ramBest = bestValues(
    selected.map((product) => capacity(product.attributes.ram)),
    'max'
  )
  const ssdBest = bestValues(
    selected.map((product) => capacity(product.attributes.ssd)),
    'max'
  )

  const cheapest = selected.reduce<number | null>((minimum, product) => {
    if (product.currentPrice === null) return minimum
    return minimum === null ? product.currentPrice : Math.min(minimum, product.currentPrice)
  }, null)

  const removeColumn = (sku: string) => {
    const next = compared.filter((value) => value !== sku)
    setCompared(next)
    removeFromContext(sku)
    window.history.replaceState(null, '', compareHref(next))
    if (reflowTimer.current !== null) window.clearTimeout(reflowTimer.current)
    setReflow(true)
    reflowTimer.current = window.setTimeout(() => {
      reflowTimer.current = null
      setReflow(false)
    }, 240)
  }

  const copyLink = async () => {
    const href = window.location.href
    let copied = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(href)
        copied = true
      }
    } catch {
      copied = false
    }
    if (!copied) {
      const area = document.createElement('textarea')
      area.value = href
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.top = '0'
      area.style.left = '-9999px'
      document.body.appendChild(area)
      area.select()
      try {
        copied = document.execCommand('copy')
      } catch {
        copied = false
      }
      area.remove()
    }
    if (copied) {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
      setToast(true)
      toastTimer.current = window.setTimeout(() => {
        toastTimer.current = null
        setToast(false)
      }, 2000)
    }
  }

  const renderRow = (
    key: string,
    label: string,
    cells: { content: React.ReactNode; best?: boolean; sku: string }[]
  ) => (
    <Fragment key={key}>
      <div className="compare-row-label">{label}</div>
      {cells.map((cell) => (
        <div
          className={`compare-cell${cell.best ? ' is-best' : ''}`}
          data-row={key}
          data-sku={cell.sku}
          data-best={cell.best ? 'true' : 'false'}
          key={`${key}-${cell.sku}`}
        >
          <span className="compare-cell__value">{cell.content}</span>
          {cell.best && (
            <span className="compare-best" data-micro="true">
              MEJOR
            </span>
          )}
        </div>
      ))}
    </Fragment>
  )

  const priceRows = selected.map((product, index) => {
    const difference =
      product.currentPrice !== null && cheapest !== null
        ? product.currentPrice - cheapest
        : null
    const differenceText =
      difference !== null && difference > 0.005
        ? `${formatSignedPrice(difference, 0)} · ${formatPercent(
            cheapest ? (difference / cheapest) * 100 : 0,
            'signed'
          )}`
        : '—'
    const change =
      product.firstPrice !== null && product.currentPrice !== null && product.firstPrice > 0
        ? ((product.currentPrice - product.firstPrice) / product.firstPrice) * 100
        : null
    return {
      product,
      current: <Price value={product.currentPrice} cents="80" />,
      difference: differenceText,
      minimum: <Price value={product.minPriceHistorico} cents="80" />,
      change: change === null ? '—' : formatPercent(change, 'signed'),
        currentBest: currentBest.has(index),
      nearMinBest: nearMinBest.has(index),
    }
  })

  const hardwareRows = selected.map((product) => ({
    product,
    cpu: product.attributes.cpu || 'Sin dato',
    ram: product.attributes.ram || 'Sin dato',
    ssd: product.attributes.ssd || 'Sin dato',
    brand: product.attributes.marca || 'Sobremesa',
  }))

  return (
    <div className="page page--compare">
      <div className="container">
        <a className="back-link compare-back" href={catalogBackHref}>
          <ArrowLeft size={14} strokeWidth={1.7} aria-hidden="true" /> Catálogo
        </a>

        <header className="compare-head">
          <div>
            <p className="eyebrow">
              <ArrowLeftRight size={13} strokeWidth={1.5} aria-hidden="true" />
              Comparador · {count} {count === 1 ? 'PC' : 'PCs'}
            </p>
            <h1>Comparador</h1>
            <p className="compare-head__lead">
              Hasta 4 PCs lado a lado. Lo mejor de cada fila se marca en azul.
            </p>
          </div>
          <div className="compare-head__actions">
            <button
              type="button"
              className="btn btn--ghost btn--sm compare-copy"
              onClick={copyLink}
            >
              <LinkIcon size={16} strokeWidth={1.7} aria-hidden="true" />
              Copiar enlace
            </button>
            <a className="btn btn--secondary btn--sm" href={HREFS.catalog}>
              <Plus size={16} strokeWidth={1.7} aria-hidden="true" />
              Añadir otro PC
            </a>
          </div>
        </header>

        {hasMissing && (
          <p className="compare-note" role="status">
            Algún PC ya no está en el catálogo
          </p>
        )}

        {count < 2 ? (
          <div className="compare-empty">
            <ArrowLeftRight size={40} strokeWidth={1.25} aria-hidden="true" />
            <h3>Elige al menos 2 PCs</h3>
            <p>Pulsa el botón de comparar en las tarjetas del catálogo.</p>
            <a className="btn btn--primary" href={HREFS.catalog}>
              Ir al catálogo
            </a>
          </div>
        ) : (
          <>
            <div className="compare-scroll-wrap">
              <div className="compare-scroll" data-compare-scroll="true">
                <div
                  className={`compare-grid compare-grid--head${reflow ? ' is-reflowing' : ''}`}
                  data-compare-count={count}
                  style={{ '--compare-count': count } as React.CSSProperties}
                >
                <div className="compare-corner" aria-hidden="true" />

                {selected.map((product) => {
                  const trend = samePriceSince(product, history)
                  return (
                    <article className="compare-head-card" data-sku={product.sku} key={product.sku}>
                      <div className="compare-head-card__top">
                        <span className="compare-head-card__brand">
                          {product.attributes.marca || 'Sobremesa'}
                        </span>
                        {product.isDiscontinued && (
                          <span className="badge badge--gone" data-micro="true">
                            Descatalogado
                          </span>
                        )}
                      </div>
                      <h2 className="compare-head-card__name" title={product.name}>
                        {product.shortName}
                      </h2>
                      <div className="compare-head-card__price">
                        <Price value={product.currentPrice} size="card" />
                      </div>
                      <div className="compare-head-card__movement">
                        {product.deltaAbs !== null &&
                        product.deltaPct !== null &&
                        Math.abs(product.deltaAbs) >= 1 &&
                        Math.abs(product.deltaPct) >= 0.05 ? (
                          <ChipDelta pct={product.deltaPct} abs={product.deltaAbs} />
                        ) : (
                          <span className="compare-same">
                            Mismo precio desde {formatDayMonth(trend)}
                          </span>
                        )}
                      </div>
                      <div className="compare-head-card__actions">
                        <a
                          className="compare-head-card__link"
                          href={productHref(product.sku)}
                          onClick={() => onOpenProduct(product.sku)}
                        >
                          Ver ficha
                        </a>
                        <button
                          type="button"
                          className="compare-remove"
                          aria-label={`Quitar ${product.name} de la comparación`}
                          onClick={() => removeColumn(product.sku)}
                        >
                          <X size={16} strokeWidth={1.8} aria-hidden="true" />
                        </button>
                      </div>
                    </article>
                  )
                })}
                </div>

                <section className="compare-chart-panel" aria-label="Evolución comparada">
                  <div className="compare-chart-panel__head">
                    <div>
                      <p className="mono-label">Evolución comparada</p>
                      <h2>Precio de los PCs seleccionados</h2>
                    </div>
                    <Segmented
                      options={[
                        { value: 'price', label: 'Precio €' },
                        { value: 'base', label: 'Base 100' },
                      ]}
                      value={mode}
                      onChange={(value) => setMode(value as 'price' | 'base')}
                      ariaLabel="Métrica de la comparación"
                    />
                  </div>
                  <div className="compare-legend" aria-hidden="true">
                    {selected.map((product, index) => (
                      <span className="compare-legend__item" key={product.sku}>
                        <span className={`compare-legend__swatch is-${index + 1}`} />
                        {shortName(product.shortName)}
                      </span>
                    ))}
                  </div>
                  <PriceChart
                    points={[]}
                    seriesSet={chartSeries}
                    height={isMobile ? 260 : 360}
                    valueFormat={mode === 'base' ? formatIndexValue : undefined}
                    refLines={
                      mode === 'base' ? [{ value: 100, label: 'Base 100' }] : []
                    }
                    milestones={MILESTONES}
                    futureDays={7}
                    chartLabel="Comparación de precios de los PCs seleccionados"
                    emptyLabel="Sin fechas comunes para comparar"
                  />
                  {mode === 'base' && (
                    <p className="compare-chart-panel__note">
                      Base 100 desde el {commonBaseDate ? formatDayMonth(commonBaseDate) : '—'}:
                      primer scrape con precio de todos los PCs.
                    </p>
                  )}
                </section>

                <div
                  className={`compare-grid compare-grid--table${reflow ? ' is-reflowing' : ''}`}
                  data-compare-count={count}
                  style={{ '--compare-count': count } as React.CSSProperties}
                >
                <Fragment key="group-price">
                  <div className="compare-group-label">PRECIO</div>
                  <div className="compare-group-rule" />
                  {renderRow(
                    'precio',
                    'Precio actual',
                    priceRows.map((row) => ({
                      content: row.current,
                      best: row.currentBest,
                      sku: row.product.sku,
                    }))
                  )}
                  {renderRow(
                    'diferencia',
                    'Diferencia con el más barato',
                    priceRows.map((row) => ({
                      content: row.difference,
                      sku: row.product.sku,
                    }))
                  )}
                  {renderRow(
                    'minimo',
                    'Mínimo histórico',
                    priceRows.map((row) => ({
                      content: row.minimum,
                      best: row.nearMinBest,
                      sku: row.product.sku,
                    }))
                  )}
                  {renderRow(
                    'cambio',
                    `Cambio desde el ${firstScrape ? formatDayMonth(firstScrape) : '—'}`,
                    priceRows.map((row) => ({
                      content: row.change,
                      sku: row.product.sku,
                    }))
                  )}
                </Fragment>

                <Fragment key="group-hardware">
                  <div className="compare-group-label">HARDWARE</div>
                  <div className="compare-group-rule" />
                  {renderRow(
                    'cpu',
                    'Procesador',
                    hardwareRows.map((row) => ({
                      content: row.cpu,
                      sku: row.product.sku,
                    }))
                  )}
                  {renderRow(
                    'ram',
                    'Memoria RAM',
                    hardwareRows.map((row, index) => ({
                      content: row.ram,
                      best: ramBest.has(index),
                      sku: row.product.sku,
                    }))
                  )}
                  {renderRow(
                    'ssd',
                    'Almacenamiento',
                    hardwareRows.map((row, index) => ({
                      content: row.ssd,
                      best: ssdBest.has(index),
                      sku: row.product.sku,
                    }))
                  )}
                  {renderRow(
                    'marca',
                    'Marca',
                    hardwareRows.map((row) => ({
                      content: row.brand,
                      sku: row.product.sku,
                    }))
                  )}
                </Fragment>

                <Fragment key="group-other">
                  <div className="compare-group-label">OTROS</div>
                  <div className="compare-group-rule" />
                  {renderRow(
                    'disponibilidad',
                    'Disponibilidad',
                    selected.map((product) => ({
                      content: product.isDiscontinued
                        ? 'Descatalogado'
                        : product.availabilityShort || 'Sin dato',
                      sku: product.sku,
                    }))
                  )}
                  {renderRow(
                    'primera',
                    'Primera observación',
                    selected.map((product) => ({
                      content: product.firstSeen
                        ? formatDayMonthYear(product.firstSeen)
                        : 'Sin dato',
                      sku: product.sku,
                    }))
                  )}
                </Fragment>
              </div>
            </div>
            </div>
            <p className="compare-footnote">
              «Mejor» compara cada fila por separado; no es una puntuación global.
            </p>
          </>
        )}
      </div>

      {toast &&
        createPortal(
          <div className="copy-toast" role="status">
            Enlace copiado
          </div>,
          document.body
        )}
    </div>
  )
}
