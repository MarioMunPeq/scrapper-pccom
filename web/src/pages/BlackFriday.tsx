import { useEffect, useMemo, useRef, useState } from 'react'
import PriceChart from '../components/PriceChart'
import Segmented from '../components/Segmented'
import Movimientos from '../components/Movimientos'
import ChipDelta from '../components/ChipDelta'
import type { Analysis, AnalysisScrape } from '../lib/analysis'
import {
  formatIndexValue,
  formatShareValue,
  formatSignedPercentValue,
  formatMissingDays,
  verdictSentence,
} from '../lib/analysis'
import { formatDayMonth, formatDayMonthYear, formatNumber } from '../lib/format'
import { BLACK_FRIDAY, CAMPAIGN_LABEL, CYBER_MONDAY } from '../lib/events'
import { gsap, prefersReducedMotion, revealSections } from '../lib/motion'

interface BlackFridayProps {
  analysis: Analysis | null
  loading: boolean
  error: string | null
  onRetry: () => void
  onOpenProduct: (sku: string) => void
}

type DateMode = 'bf' | 'cm' | 'last'
type RankingTab = 'rebaja-real' | 'subio' | 'subio-y-bajo'

const HISTORY_URL =
  'https://github.com/MarioMunPeq/scrapper-pccom/blob/main/data/history.csv'

function useMediaQuery(queryText: string): boolean {
  const [matches, setMatches] = useState(false)
  useEffect(() => {
    const query = window.matchMedia(queryText)
    const update = () => setMatches(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [queryText])
  return matches
}

function useInView<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [inView, setInView] = useState(false)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    if (prefersReducedMotion()) {
      setInView(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true)
          observer.disconnect()
        }
      },
      { threshold: 0.25 }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return { ref, inView }
}

function StackedBar({
  cheaper,
  equal,
  expensive,
  label,
}: {
  cheaper: number
  equal: number
  expensive: number
  label: string
}) {
  const { ref, inView } = useInView<HTMLDivElement>()
  return (
    <div className="bf-stack" ref={ref} role="img" aria-label={label}>
      <span
        className="bf-stack__seg bf-stack__seg--down"
        style={{ width: inView ? `${cheaper}%` : '0%' }}
      />
      <span
        className="bf-stack__seg bf-stack__seg--equal"
        style={{ width: inView ? `${equal}%` : '0%' }}
      />
      <span
        className="bf-stack__seg bf-stack__seg--up"
        style={{ width: inView ? `${expensive}%` : '0%' }}
      />
    </div>
  )
}

function Histogram({ values, label }: { values: number[]; label: string }) {
  const { ref, inView } = useInView<HTMLDivElement>()

  const model = useMemo(() => {
    if (!values.length) return null
    const maxAbs = Math.max(4, ...values.map((value) => Math.abs(value)))
    const half = Math.max(9, Math.ceil(maxAbs / 2) * 2 + 1)
    const totalBins = half
    const counts = Array.from({ length: totalBins }, () => 0)
    for (const value of values) {
      const clamped = Math.max(-half, Math.min(half - 0.0001, value))
      const index = Math.floor((clamped + half) / 2)
      counts[Math.min(totalBins - 1, Math.max(0, index))] += 1
    }
    const maxCount = Math.max(1, ...counts)
    const zeroIndex = (totalBins - 1) / 2
    return { half, totalBins, counts, maxCount, zeroIndex }
  }, [values])

  if (!model) return <p className="bf-empty">Sin datos comparables en esta fecha.</p>

  return (
    <div className="bf-hist" ref={ref} role="img" aria-label={label}>
      <div className="bf-hist__plot">
        <span className="bf-hist__zero-line" aria-hidden="true" />
        {model.counts.map((count, index) => {
          const kind =
            index === model.zeroIndex ? 'zero' : index < model.zeroIndex ? 'down' : 'up'
          const height = Math.max(2, (count / model.maxCount) * 50)
          return (
            <span className="bf-hist__col" key={index}>
              <span
                className={`bf-hist__bar bf-hist__bar--${kind}`}
                style={{
                  height: inView ? `${height}%` : '0%',
                  ...(index < model.zeroIndex
                    ? { top: '50%' }
                    : { bottom: '50%' }),
                }}
                title={`${formatSignedPercentValue(
                  -model.half + index * 2
                )} a ${formatSignedPercentValue(-model.half + (index + 1) * 2)}: ${count}`}
              />
            </span>
          )
        })}
      </div>
      <div className="bf-hist__axis" aria-hidden="true">
        <span>−{model.half} %</span>
        <span>0</span>
        <span>+{model.half} %</span>
      </div>
    </div>
  )
}

function Skeleton() {
  return (
    <div className="page page--analysis">
      <div className="container">
        <div className="bf-skeleton" aria-hidden="true">
          <div className="skeleton" style={{ width: 180, height: 16 }} />
          <div className="skeleton" style={{ width: '62%', height: 72, marginTop: 24 }} />
          <div className="skeleton" style={{ width: '48%', height: 24, marginTop: 24 }} />
          <div className="skeleton" style={{ width: '100%', height: 360, marginTop: 64 }} />
        </div>
        <p className="mono-label" role="status" style={{ marginTop: 24 }}>
          Calculando la campaña…
        </p>
      </div>
    </div>
  )
}

function scrapeFor(analysis: Analysis, mode: DateMode): AnalysisScrape | null {
  const date =
    mode === 'bf'
      ? analysis.summary.bfDate
      : mode === 'cm'
        ? analysis.summary.cmDate
        : analysis.summary.lastDate
  return analysis.scrapes.find((scrape) => scrape.date === date) || null
}

function changesFor(analysis: Analysis, mode: DateMode): number[] {
  const key =
    mode === 'bf' ? 'changeBfPct' : mode === 'cm' ? 'changeCmPct' : 'changeLastPct'
  return analysis.skus
    .map((sku) => sku[key])
    .filter((value): value is number => value !== null && Number.isFinite(value))
}

function PercentKpi({ label, pct, count }: { label: string; pct: number; count: number }) {
  return (
    <div className="bf-kpi">
      <span className="mono-label">{label}</span>
      <strong className="bf-kpi__value">{formatShareValue(pct)}</strong>
      <span className="bf-kpi__count">
        {formatNumber(count)} {count === 1 ? 'PC' : 'PCs'}
      </span>
    </div>
  )
}

export default function BlackFriday({
  analysis,
  loading,
  error,
  onRetry,
  onOpenProduct,
}: BlackFridayProps) {
  const scopeRef = useRef<HTMLDivElement>(null)
  const isMobile = useMediaQuery('(max-width: 639px)')
  const [mode, setMode] = useState<DateMode>('bf')
  const [rankingTab, setRankingTab] = useState<RankingTab>('rebaja-real')

  useEffect(() => {
    if (!analysis || !scopeRef.current) return
    if (prefersReducedMotion()) return
    const scope = scopeRef.current
    const context = gsap.context(() => {
      gsap.fromTo(
        '.bf-hero__main, .bf-hero__panel',
        { opacity: 0, y: 16 },
        { opacity: 1, y: 0, duration: 0.7, stagger: 0.08, ease: 'power2.out', delay: 0.1 }
      )
    }, scope)
    const cleanup = revealSections(scope)
    return () => {
      context.revert()
      cleanup()
    }
  }, [analysis])

  const indexPoints = useMemo(() => {
    if (!analysis) return []
    return analysis.scrapes
      .filter((scrape) => scrape.index !== null)
      .map((scrape) => [scrape.date, scrape.index as number] as [string, number])
  }, [analysis])

  const cheaperBars = useMemo(() => {
    if (!analysis) return []
    return analysis.scrapes
      .filter((scrape) => scrape.index !== null)
      .map((scrape) => ({ date: scrape.date, value: scrape.cheaperPct }))
  }, [analysis])

  const tooltipRows = useMemo(() => {
    if (!analysis) return {}
    return Object.fromEntries(
      analysis.scrapes.map((scrape) => [
        scrape.date,
        [{ label: 'Cesta', value: `${formatNumber(scrape.basket)} PCs` }],
      ])
    )
  }, [analysis])

  if (loading) return <Skeleton />

  if (error || !analysis) {
    return (
      <div className="page page--analysis">
        <div className="container">
          <div className="fatal" role="alert">
            <p className="eyebrow">Análisis no disponible</p>
            <h1>No se ha podido cargar el análisis.</h1>
            <p>{error ?? 'El archivo analysis.json no está disponible.'}</p>
            <button type="button" className="btn btn--primary" onClick={onRetry}>
              Reintentar
            </button>
          </div>
        </div>
      </div>
    )
  }

  const summary = analysis.summary
  const bf = analysis.scrapes.find((scrape) => scrape.date === summary.bfDate) || null
  const cm = analysis.scrapes.find((scrape) => scrape.date === summary.cmDate) || null
  const last = analysis.scrapes.find((scrape) => scrape.date === summary.lastDate) || null
  const selected = scrapeFor(analysis, mode)
  const changes = changesFor(analysis, mode)
  const missingSentence = formatMissingDays(analysis.missingDates.map(formatDayMonth))

  const pvprPoints = analysis.scrapes
    .filter((scrape) => scrape.pvprMedianoBajo !== null)
    .map((scrape) => [scrape.date, scrape.pvprMedianoBajo as number] as [string, number])

  const patternOptions = [
    { value: 'rebaja-real', label: 'Rebajas reales', count: summary.patterns['rebaja-real'].count },
    { value: 'subio', label: 'Subieron', count: summary.patterns.subio.count },
    {
      value: 'subio-y-bajo',
      label: 'Subió y luego bajó',
      count: summary.patterns['subio-y-bajo'].count,
    },
  ]

  const rankingItems =
    rankingTab === 'rebaja-real'
      ? summary.topReductions
      : rankingTab === 'subio'
        ? summary.topRises
        : summary.subioYBajo

  const rankingLabels: Record<RankingTab, string> = {
    'rebaja-real': 'Rebajas reales',
    subio: 'Subieron',
    'subio-y-bajo': 'Subió y luego bajó',
  }

  return (
    <div className="page page--analysis" ref={scopeRef}>
      <div className="container">
        <header className="bf-hero">
          <div className="bf-hero__main">
            <p className="eyebrow">
              <span className="eyebrow__dot" aria-hidden="true" />
              ANÁLISIS · BLACK FRIDAY 2026
            </p>
            <h1 className="bf-hero__title">
              ¿Fue real el <em>Black Friday</em>?
            </h1>
            <p className="bf-hero__lead body-lg" data-verdict={summary.verdict.label}>
              {verdictSentence(analysis)}
            </p>
          </div>

          <aside className="bf-hero__panel" aria-label="Resumen de la campaña">
            <div className="bf-hero__panel-head">
              <span className="mono-label">Cambio mediano</span>
              <span className="bf-hero__panel-date">{formatDayMonth(summary.bfDate)}</span>
            </div>
            <strong
              className="bf-hero__index"
              data-bf-index={summary.indexBf ?? undefined}
            >
              {formatSignedPercentValue(
                summary.indexBf === null ? null : summary.indexBf - 100
              )}
            </strong>
            <div className="bf-hero__splits">
              <div>
                <span className="mono-label">PCs más baratos</span>
                <strong data-bf-cheaper={bf?.cheaperPct ?? 0}>
                  {formatShareValue(bf?.cheaperPct ?? 0)}
                </strong>
                <small>{formatNumber(bf?.cheaperCount ?? 0)} PCs</small>
              </div>
              <div>
                <span className="mono-label">PCs más caros</span>
                <strong data-bf-expensive={bf?.expensivePct ?? 0}>
                  {formatShareValue(bf?.expensivePct ?? 0)}
                </strong>
                <small>{formatNumber(bf?.expensiveCount ?? 0)} PCs</small>
              </div>
            </div>
            <span className="bf-verdict" data-verdict-chip={summary.verdict.label}>
              {summary.verdict.label}
            </span>
            <p className="bf-hero__meta" data-bf-basket={summary.verdict.basket}>
              Cesta: {formatNumber(summary.verdict.basket)} PCs comparables · base{' '}
              {analysis.baseline ? formatDayMonthYear(analysis.baseline) : '—'}
            </p>
          </aside>
        </header>

        <section className="section" data-reveal aria-labelledby="indice-title">
          <div className="section-head">
            <div className="section-head__main">
              <span className="section-head__index">01</span>
              <div>
                <h2 id="indice-title">El índice de precios</h2>
              </div>
            </div>
            <p className="section-head__note">
              Mediana de la cesta comparable en cada scrape, con la base del{' '}
              {analysis.baseline ? formatDayMonth(analysis.baseline) : '—'} en 100. Las barras
              inferiores muestran el porcentaje de PCs más baratos que la base.
            </p>
          </div>

          <div className="chart-panel">
            <div className="chart-panel__head">
              <div>
                <p className="chart-panel__title">Índice de la cesta</p>
                <p className="chart-panel__meta">
                  Base 100 · {formatDayMonth(analysis.scrapes[0]?.date)} —{' '}
                  {formatDayMonth(summary.lastDate)}
                </p>
              </div>
              <div className="legend" aria-hidden="true">
                <span className="legend__key">
                  <span className="legend__swatch legend__swatch--line" /> Índice
                </span>
                <span className="legend__key">
                  <span className="legend__swatch legend__swatch--bar" /> % más baratos
                </span>
              </div>
            </div>

            <PriceChart
              points={indexPoints}
              bars={cheaperBars}
              refLines={[
                {
                  value: 100,
                  label: `Precio del ${
                    analysis.baseline ? formatDayMonth(analysis.baseline) : 'día base'
                  }`,
                },
              ]}
              bands={[{ from: BLACK_FRIDAY, to: CYBER_MONDAY, label: CAMPAIGN_LABEL }]}
              valueFormat={formatIndexValue}
              barLabel="% más baratos"
              barFormat={formatShareValue}
              tooltipRows={tooltipRows}
              height={isMobile ? 260 : 360}
              futureDays={0}
              chartLabel="Índice de precios de la cesta comparable"
              emptyLabel="Sin datos comparables"
            />
            {missingSentence && <p className="chart-note">{missingSentence}</p>}
          </div>
        </section>

        <section className="section" data-reveal aria-labelledby="cada-pc-title">
          <div className="section-head">
            <div className="section-head__main">
              <span className="section-head__index">02</span>
              <div>
                <h2 id="cada-pc-title">Qué pasó con cada PC</h2>
              </div>
            </div>
            <p className="section-head__note">
              Comparación del precio de cada PC con su precio en la base. El histograma agrupa
              los cambios en tramos de 2 puntos porcentuales.
            </p>
          </div>

          <div className="bf-changes">
            <Segmented
              ariaLabel="Fecha de comparación"
              value={mode}
              onChange={(value) => setMode(value as DateMode)}
              options={[
                { value: 'bf', label: 'Black Friday', count: bf?.basket },
                { value: 'cm', label: 'Cyber Monday', count: cm?.basket },
                { value: 'last', label: 'Último', count: last?.basket },
              ]}
            />

            {selected ? (
              <>
                <StackedBar
                  cheaper={selected.cheaperPct}
                  equal={selected.equalPct}
                  expensive={selected.expensivePct}
                  label={`Reparto de ${formatNumber(selected.basket)} PCs: ${formatShareValue(
                    selected.cheaperPct
                  )} más baratos, ${formatShareValue(selected.equalPct)} sin cambios y ${formatShareValue(
                    selected.expensivePct
                  )} más caros.`}
                />
                <div className="bf-kpis">
                  <PercentKpi
                    label="Más baratos"
                    pct={selected.cheaperPct}
                    count={selected.cheaperCount}
                  />
                  <PercentKpi
                    label="Sin cambios"
                    pct={selected.equalPct}
                    count={selected.equalCount}
                  />
                  <PercentKpi
                    label="Más caros"
                    pct={selected.expensivePct}
                    count={selected.expensiveCount}
                  />
                </div>
                <Histogram
                  values={changes}
                  label={`Histograma de cambios frente a la base el ${formatDayMonth(
                    selected.date
                  )}`}
                />
                <p className="bf-changes__note">
                  Cambio de precio frente a la base en tramos de 2 %. Bajan en verde, suben en
                  rojo y el tramo central es el que queda prácticamente igual.
                </p>
              </>
            ) : (
              <p className="bf-empty">Sin datos comparables en esta fecha.</p>
            )}
          </div>
        </section>

        <section className="section" data-reveal aria-labelledby="rebajas-title">
          <div className="section-head">
            <div className="section-head__main">
              <span className="section-head__index">03</span>
              <div>
                <h2 id="rebajas-title">Los que sí bajaron</h2>
              </div>
            </div>
            <p className="section-head__note">
              Rebajas reales, subidas previas y movimientos de ida y vuelta. Cada fila enlaza
              a la ficha del PC con su histórico completo.
            </p>
          </div>

          <div className="movements movements--analysis">
            <div className="movements__head">
              <Segmented
                ariaLabel="Tipo de movimiento del análisis"
                value={rankingTab}
                onChange={(value) => setRankingTab(value as RankingTab)}
                options={patternOptions}
              />
              <div className="movements__links">
                <span className="movements__hint">
                  {rankingItems.length} de {summary.patternTotal} PCs analizados
                </span>
              </div>
            </div>
            <Movimientos
              items={rankingItems}
              baselineLabel={analysis.baseline ? formatDayMonth(analysis.baseline) : '—'}
              emptyLabel="Ningún PC cumple esta condición con los datos disponibles."
              onOpenProduct={onOpenProduct}
              label={rankingLabels[rankingTab]}
            />
          </div>
        </section>

        <section className="section" data-reveal aria-labelledby="pvpr-title">
          <div className="section-head">
            <div className="section-head__main">
              <span className="section-head__index">04</span>
              <div>
                <h2 id="pvpr-title">¿Y el PVPR?</h2>
              </div>
            </div>
            <p className="section-head__note">
              El descuento mediano que la tienda anuncia sobre su precio de referencia.
            </p>
          </div>

          <div className="bf-pvpr">
            <PriceChart
              points={pvprPoints}
              valueFormat={formatShareValue}
              height={200}
              futureDays={0}
              chartLabel="Descuento mediano sobre el PVPR"
              emptyLabel="Sin datos de PVPR en el histórico"
            />
            <p className="bf-pvpr__text">
              El descuento mediano sobre el PVPR fue{' '}
              {formatShareValue(summary.pvprBase)} el{' '}
              {analysis.baseline ? formatDayMonth(analysis.baseline) : '—'} y{' '}
              {formatShareValue(summary.pvprBf)} el {formatDayMonth(summary.bfDate)}.{' '}
              {formatNumber(summary.pvprChanged)} de {formatNumber(summary.pvprComparable)} PCs
              cambiaron su PVPR.
            </p>
            <p className="bf-note">
              El PVPR es un precio de referencia que publica la tienda; no es una rebaja real.
            </p>
          </div>
        </section>

        <section className="section" data-reveal aria-labelledby="marcas-title">
          <div className="section-head">
            <div className="section-head__main">
              <span className="section-head__index">05</span>
              <div>
                <h2 id="marcas-title">Por marca</h2>
              </div>
            </div>
            <p className="section-head__note">
              Marcas con al menos 5 PCs comparables en el último scrape. El cambio mediano se
              mide frente a la base.
            </p>
          </div>

          {summary.brands.length ? (
            <>
              <div className="bf-table-wrap">
                <table className="bf-table">
                  <thead>
                    <tr>
                      <th scope="col">Marca</th>
                      <th scope="col">PCs</th>
                      <th scope="col">Cambio mediano</th>
                      <th scope="col">% que bajan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.brands.map((brand) => (
                      <tr key={brand.brand}>
                        <th scope="row">{brand.brand}</th>
                        <td>{formatNumber(brand.n)}</td>
                        <td>
                          <ChipDelta pct={brand.medianChangePct} abs={null} />
                        </td>
                        <td className="bf-table__num">
                          {formatShareValue(brand.fallingPct)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="bf-brands-mobile">
                {summary.brands.map((brand) => (
                  <li key={brand.brand}>
                    <div className="bf-brands-mobile__top">
                      <strong>{brand.brand}</strong>
                      <span>{formatNumber(brand.n)} PCs</span>
                    </div>
                    <div className="bf-brands-mobile__bottom">
                      <ChipDelta pct={brand.medianChangePct} abs={null} />
                      <span>{formatShareValue(brand.fallingPct)} bajan</span>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="bf-empty">
              Sin marcas con al menos 5 PCs comparables en el último scrape.
            </p>
          )}
        </section>

        <section className="section bf-method" data-reveal aria-labelledby="metodologia-title">
          <div className="section-head">
            <div className="section-head__main">
              <span className="section-head__index">06</span>
              <div>
                <h2 id="metodologia-title">Metodología y límites</h2>
              </div>
            </div>
            <p className="section-head__note">
              Qué entra en la cesta, cómo se calcula y qué no se puede concluir con estos datos.
            </p>
          </div>

          <ol className="bf-method__list">
            <li>
              <strong>Cesta.</strong> Solo PCs de sobremesa RTX 5070 vendidos por PcComponentes,
              con IVA incluido, que tienen precio en el primer scrape disponible y en la fecha
              comparada. La base es el primer scrape: {formatDayMonthYear(analysis.baseline)}.
            </li>
            <li>
              <strong>Índice.</strong> Para cada fecha se calcula 100 × la mediana de
              precio(fecha) / precio(base). El 100 es el precio de la base; por encima, los
              precios suben; por debajo, bajan.
            </li>
            <li>
              <strong>Rebaja real.</strong> Un PC entra en rebaja real cuando su precio de
              campaña queda al menos 1 € y un 0,5 % por debajo del mínimo visto antes de Black
              Friday. La subida previa exige al menos dos scrapes anteriores y un 0,5 % sobre la
              base.
            </li>
            <li>
              <strong>Solo RTX 5070 de PcComponentes.</strong> No es una muestra del mercado de
              PCs ni de otras tiendas, y no permite afirmar qué pasó antes del primer scrape
              del histórico.
            </li>
            <li>
              <strong>Días sin datos.</strong> Los días sin scrape no se interpolan: la gráfica
              los dibuja como tramos discontinuos y la nota enumera las fechas que faltan.
            </li>
            <li>
              <strong>PCs ausentes en la base.</strong> Un PC que no tiene precio en el primer
              scrape queda fuera de la cesta y no se rellena con una estimación. Si desaparece
              algún día, deja de contar solo ese día.
            </li>
          </ol>

          <p className="bf-method__source">
            Fuente comprobable: <a href={HISTORY_URL} target="_blank" rel="noreferrer">history.csv</a>{' '}
            del repositorio. Los importes son precios finales con IVA y los porcentajes se
            calculan con los datos disponibles, sin redondeos inventados.
          </p>
        </section>
      </div>
    </div>
  )
}
