import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react'
import {
  dayNumber,
  formatDayMonth,
  formatFullDate,
  formatPercent,
  formatPrice2,
  isoFromDay,
} from '../lib/format'
import { buildAxis, buildTimeTicks, formatAxisEuro, medianInterval } from '../lib/scale'
import { prefersReducedMotion } from '../lib/motion'

export interface PricePoint {
  date: string
  value: number
}

export interface PriceChartBar {
  date: string
  value: number
}

export interface PriceChartMilestone {
  date: string
  label: string
}

export interface PriceChartRefLine {
  value: number
  label?: string
}

export interface PriceChartBand {
  from: string
  to: string
  label?: string
}

export interface PriceChartTooltipRow {
  label: string
  value: string
}

export interface PriceChartSeries {
  id: string
  label: string
  points: PricePoint[] | [string, number][]
  /** Precios originales por fecha; permiten ordenar el tooltip por precio en Base 100. */
  pricePoints?: PricePoint[] | [string, number][]
}

interface PriceChartProps {
  points: PricePoint[] | [string, number][]
  pvpr?: number | null
  bars?: PriceChartBar[]
  milestones?: PriceChartMilestone[]
  /** Líneas horizontales de referencia (por ejemplo, la base 100). */
  refLines?: PriceChartRefLine[]
  /** Franjas de fechas con fondo suave (por ejemplo, la campaña). */
  bands?: PriceChartBand[]
  height?: number
  chartLabel?: string
  emptyLabel?: string
  /** Formato del valor principal y del eje Y. Por defecto, euros. */
  valueFormat?: (value: number) => string
  /** Etiqueta de la fila de barras en el tooltip. */
  barLabel?: string
  /** Formato del valor de las barras en el tooltip. */
  barFormat?: (value: number) => string
  /** Filas extra del tooltip, indexadas por fecha ISO. */
  tooltipRows?: Record<string, PriceChartTooltipRow[]>
  /** Días de zona futura tras el último scrape (máximo 7). */
  futureDays?: number
  /** Series múltiples para el comparador; sustituyen a `points`. */
  seriesSet?: PriceChartSeries[]
}

interface HoverState {
  index: number
  x: number
  y: number
  milestone: string | null
}

function useElementWidth<T extends HTMLElement>(ref: RefObject<T | null>): number {
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const update = (value: number) => setWidth((current) => (Math.abs(current - value) > 0.5 ? value : current))
    update(element.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => {
      if (entries[0]) update(entries[0].contentRect.width)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])

  return width
}

function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(max-width: 639px)')
    const update = () => setMobile(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return mobile
}

function normalizePoints(input: PricePoint[] | [string, number][]): PricePoint[] {
  const list: PricePoint[] = []
  for (const entry of input) {
    const date = Array.isArray(entry) ? String(entry[0]) : entry.date
    const value = Array.isArray(entry) ? Number(entry[1]) : Number(entry.value)
    if (!date || !Number.isFinite(value)) continue
    list.push({ date: date.slice(0, 10), value })
  }
  list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const byDate = new Map<string, PricePoint>()
  for (const point of list) byDate.set(point.date, point)
  return [...byDate.values()]
}

function linePath(points: { x: number; y: number }[]): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
}

function areaPath(points: { x: number; y: number }[], baseline: number): string {
  if (points.length < 2) return ''
  const head = points[0]
  const tail = points[points.length - 1]
  return `${linePath(points)} L${tail.x.toFixed(2)} ${baseline.toFixed(2)} L${head.x.toFixed(2)} ${baseline.toFixed(2)} Z`
}

function SingleSeriesChart({
  points,
  pvpr = null,
  bars = [],
  milestones = [],
  refLines = [],
  bands = [],
  height = 320,
  chartLabel = 'Evolución del precio',
  emptyLabel = 'Sin datos de precio todavía',
  valueFormat,
  barLabel = 'PCs que bajan',
  barFormat,
  tooltipRows,
  futureDays = 7,
}: PriceChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const width = useElementWidth(containerRef)
  const isMobile = useIsMobile()
  const rawId = useId().replace(/[^a-zA-Z0-9]/g, '')
  const areaId = `chart-area-${rawId}`
  const hatchId = `chart-hatch-${rawId}`
  const [drawn, setDrawn] = useState(false)
  const [hover, setHover] = useState<HoverState | null>(null)
  const [active, setActive] = useState<number | null>(null)
  // En táctil el tooltip queda fijado hasta el siguiente toque fuera.
  const [pinned, setPinned] = useState(false)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const [tooltipWidth, setTooltipWidth] = useState(0)

  const series = useMemo(() => normalizePoints(points), [points])

  useEffect(() => {
    const node = containerRef.current
    if (!node) return
    if (prefersReducedMotion()) {
      setDrawn(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setDrawn(true)
          observer.disconnect()
        }
      },
      { threshold: 0.3 }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  // Mide el tooltip para mantenerlo dentro del contenedor (móvil 390px).
  useEffect(() => {
    if (!hover) return
    const node = tooltipRef.current
    if (!node) return
    const next = node.offsetWidth
    if (next && Math.abs(next - tooltipWidth) > 0.5) setTooltipWidth(next)
  }, [hover, tooltipWidth])

  const layout = useMemo(() => {
    const margin = isMobile
      ? { top: 40, right: 12, bottom: 36, left: 48 }
      : { top: 40, right: 24, bottom: 36, left: 64 }
    const innerW = Math.max(10, width - margin.left - margin.right)
    const innerH = Math.max(40, height - margin.top - margin.bottom)

    if (!series.length) {
      const emptyAxis = buildAxis([])
      return {
        margin,
        innerW,
        innerH,
        left: margin.left,
        right: margin.left + innerW,
        top: margin.top,
        bottom: margin.top + innerH,
        x: () => margin.left,
        y: () => margin.top,
        plotted: [],
        solidRuns: [],
        dashedRuns: [],
        yTicks: [],
        xTicks: [],
        futureRect: null,
        domainStart: 0,
        domainEnd: 1,
        dataEnd: 0,
        single: false,
        milestoneLayout: [],
        barLayout: [],
        barMax: 0,
        bandLayout: [],
        refLineLayout: [],
        axis: emptyAxis,
      }
    }

    const days = series.map((point) => dayNumber(point.date)).filter((day) => Number.isFinite(day))
    const dataStart = days[0]
    const dataEnd = days[days.length - 1]
    const dataSpan = dataEnd - dataStart
    const single = series.length === 1
    const future = !single && dataSpan < 30
    const domainStart = single ? dataStart - 1 : dataStart
    const domainEnd = single ? dataStart + 1 : future ? dataEnd + futureDays : dataEnd
    const span = Math.max(1, domainEnd - domainStart)

    // El dominio del eje Y usa SOLO el precio. El PVPR solo entra si se pide
    // explícitamente (switch de la cabecera del gráfico).
    const values = series.map((point) => point.value)
    if (pvpr !== null && Number.isFinite(pvpr) && pvpr > 0) values.push(pvpr)
    for (const line of refLines) {
      if (Number.isFinite(line.value)) values.push(line.value)
    }
    const axis = buildAxis(values)

    const x = (day: number) => margin.left + ((day - domainStart) / span) * innerW
    const y = (value: number) => margin.top + (1 - (value - axis.min) / (axis.max - axis.min || 1)) * innerH

    const plotted = series.map((point) => ({
      ...point,
      day: dayNumber(point.date),
      x: x(dayNumber(point.date)),
      y: y(point.value),
    }))

    const gaps = plotted.slice(1).map((point, index) => {
      const previous = plotted[index]
      const gap = point.day - previous.day
      const typical = medianInterval(plotted.map((p) => p.day))
      return gap > typical * 1.5 && gap > 1
    })

    const solidRuns: { x: number; y: number }[][] = []
    const dashedRuns: { x: number; y: number }[][] = []
    let run: { x: number; y: number }[] = plotted.length ? [{ x: plotted[0].x, y: plotted[0].y }] : []
    for (let index = 1; index < plotted.length; index++) {
      if (gaps[index - 1]) {
        if (run.length > 1) solidRuns.push(run)
        dashedRuns.push([
          { x: plotted[index - 1].x, y: plotted[index - 1].y },
          { x: plotted[index].x, y: plotted[index].y },
        ])
        run = [{ x: plotted[index].x, y: plotted[index].y }]
      } else {
        run.push({ x: plotted[index].x, y: plotted[index].y })
      }
    }
    if (run.length > 1) solidRuns.push(run)

    const yTicks = axis.ticks.map((tick) => ({ value: tick, y: y(tick) }))
    const xTicks = buildTimeTicks(Math.round(domainStart), Math.round(domainEnd)).map((day) => ({
      day,
      x: x(day),
      label: formatDayMonth(isoFromDay(day)),
      future: day > dataEnd + 0.001,
    }))

    const futureRect =
      future && dataEnd < domainEnd
        ? { x: x(dataEnd), y: margin.top, width: x(domainEnd) - x(dataEnd), height: innerH }
        : null

    // Franjas de campaña: fondo suave detrás de la serie. Se extiende el borde
    // derecho un día para incluir la fecha final completa.
    const bandLayout = bands
      .map((band) => {
        const from = dayNumber(band.from)
        const to = dayNumber(band.to)
        if (!Number.isFinite(from) || !Number.isFinite(to)) return null
        const start = Math.min(from, to)
        const end = Math.max(from, to)
        const left = Math.max(margin.left, x(start))
        const right = Math.min(margin.left + innerW, x(end + 1))
        if (right - left < 1) return null
        const label = band.label || ''
        const labelWidth = Math.max(0, label.length * 5.8)
        const labelX = Math.min(
          Math.max((left + right) / 2, margin.left + labelWidth / 2),
          margin.left + innerW - labelWidth / 2
        )
        return { x: left, width: right - left, label, labelX }
      })
      .filter((band): band is NonNullable<typeof band> => band !== null)

    const refLineLayout = refLines
      .filter((line) => Number.isFinite(line.value))
      .map((line) => ({ value: line.value, y: y(line.value), label: line.label || '' }))

    // Etiquetas de hitos en una franja reservada de 28px SOBRE el área del
    // gráfico. Nunca pisan la rejilla ni la etiqueta de zona futura.
    const milestoneLayout: { x: number; labelX: number; y: number; label: string; width: number }[] = []
    let lastRight = -Infinity
    for (const milestone of milestones) {
      const day = dayNumber(milestone.date)
      if (!Number.isFinite(day) || day < domainStart || day > domainEnd) continue
      const px = x(day)
      const labelWidth = Math.max(56, milestone.label.length * 6 + 16)
      let left = px - labelWidth / 2
      if (left < lastRight + 8) left = lastRight + 8
      if (left + labelWidth > margin.left + innerW) left = margin.left + innerW - labelWidth
      if (left < margin.left) left = margin.left
      lastRight = left + labelWidth
      milestoneLayout.push({
        x: px,
        labelX: left + labelWidth / 2,
        y: 14,
        label: milestone.label,
        width: labelWidth,
      })
    }

    const barMax = bars.reduce((max, bar) => Math.max(max, bar.value), 0)
    const barZone = bars.length ? 56 : 0
    const barLayout = bars
      .map((bar) => {
        const day = dayNumber(bar.date)
        if (!Number.isFinite(day) || day < domainStart || day > domainEnd) return null
        const ratio = barMax > 0 ? bar.value / barMax : 0
        const barHeight = Math.max(2, ratio * (barZone - 12))
        return {
          date: bar.date,
          value: bar.value,
          x: x(day),
          y: margin.top + innerH - barHeight,
          height: barHeight,
        }
      })
      .filter((bar): bar is NonNullable<typeof bar> => bar !== null)

    return {
      margin,
      innerW,
      innerH,
      left: margin.left,
      right: margin.left + innerW,
      top: margin.top,
      bottom: margin.top + innerH,
      x,
      y,
      plotted,
      solidRuns,
      dashedRuns,
      yTicks,
      xTicks,
      futureRect,
      domainStart,
      domainEnd,
      dataEnd,
      single,
      milestoneLayout,
      barLayout,
      barMax,
      bandLayout,
      refLineLayout,
      axis,
    }
  }, [series, width, height, isMobile, pvpr, bars, milestones, refLines, bands])

  const hasLayout = 'plotted' in layout

  const hoverFromPointer = (clientX: number, clientY: number) => {
    const svg = svgRef.current
    if (!svg || !hasLayout || !series.length) return
    const rect = svg.getBoundingClientRect()
    const px = Math.min(Math.max(clientX - rect.left, layout.left), layout.right)
    const py = clientY - rect.top
    const ratio = (px - layout.left) / Math.max(1, layout.innerW)
    const day = layout.domainStart + ratio * (layout.domainEnd - layout.domainStart)
    let bestIndex = 0
    let bestDistance = Infinity
    layout.plotted.forEach((point, index) => {
      const distance = Math.abs(point.day - day)
      if (distance < bestDistance) {
        bestDistance = distance
        bestIndex = index
      }
    })
    const nearest = layout.plotted[bestIndex]
    let milestone: string | null = null
    let milestoneDistance = Infinity
    for (const marker of layout.milestoneLayout) {
      const distance = Math.abs(marker.x - px)
      if (distance < milestoneDistance && distance < 16) {
        milestoneDistance = distance
        milestone = marker.label
      }
    }
    setHover({ index: bestIndex, x: nearest.x, y: Math.min(Math.max(py, layout.top), layout.bottom), milestone })
    setActive(bestIndex)
  }

  const clearHover = () => {
    setHover(null)
    setActive(null)
    setPinned(false)
  }

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    const coarse = event.pointerType === 'touch' || event.pointerType === 'pen'
    if (coarse) {
      // Un toque fija el tooltip; el siguiente toque fuera lo cierra.
      if (pinned) {
        clearHover()
        return
      }
      hoverFromPointer(event.clientX, event.clientY)
      setPinned(true)
      return
    }
    hoverFromPointer(event.clientX, event.clientY)
  }

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const coarse = event.pointerType === 'touch' || event.pointerType === 'pen'
    if (pinned || coarse) return
    hoverFromPointer(event.clientX, event.clientY)
  }

  const onPointerLeave = () => {
    if (!pinned) clearHover()
  }

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (!hasLayout || !layout.plotted.length) return
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const current = active ?? layout.plotted.length - 1
    const next = Math.min(
      layout.plotted.length - 1,
      Math.max(0, current + (event.key === 'ArrowRight' ? 1 : -1))
    )
    const point = layout.plotted[next]
    setActive(next)
    setHover({ index: next, x: point.x, y: point.y, milestone: null })
  }

  const svgHeight = Math.max(120, height)
  const formatValue = valueFormat ?? formatAxisEuro
  const formatBar = barFormat ?? ((value: number) => String(value))
  const activePoint = hover && hasLayout ? layout.plotted[hover.index] : null
  const activePrevious =
    activePoint && hasLayout && hover && hover.index > 0 ? layout.plotted[hover.index - 1] : null
  const activeBar =
    activePoint && hasLayout
      ? layout.barLayout.find((bar) => bar.date === activePoint.date) ?? null
      : null
  const ariaSummary = useMemo(() => {
    if (!series.length) return emptyLabel
    const values = series.map((point) => point.value)
    const min = Math.min(...values)
    const max = Math.max(...values)
    const first = series[0]
    const last = series[series.length - 1]
    const delta = first.value !== 0 ? ((last.value - first.value) / first.value) * 100 : 0
    return `${chartLabel}. ${formatDayMonth(first.date)} a ${formatDayMonth(
      last.date
    )}. Entre ${formatValue(min)} y ${formatValue(max)}. Variación ${formatPercent(delta)}.`
  }, [series, chartLabel, emptyLabel, formatValue])

  const liveText =
    activePoint && hasLayout
      ? `${formatFullDate(activePoint.date)}: ${formatValue(activePoint.value)}${
          activePrevious
            ? `, variación ${formatPercent(
                ((activePoint.value - activePrevious.value) / activePrevious.value) * 100
              )}`
            : ''
        }`
      : ''

  const tooltipPad = 8
  const tooltipHalf = (tooltipWidth || 168) / 2
  let tooltipLeft = 0
  let tooltipTransform = 'translateX(-50%)'
  if (hover) {
    tooltipLeft = hover.x
    if (hover.x - tooltipHalf < tooltipPad) {
      tooltipLeft = tooltipPad
      tooltipTransform = 'translateX(0)'
    } else if (hover.x + tooltipHalf > width - tooltipPad) {
      tooltipLeft = width - tooltipPad
      tooltipTransform = 'translateX(-100%)'
    }
  }

  if (!width) {
    return <div ref={containerRef} className="chart" style={{ height: svgHeight }} aria-hidden="true" />
  }

  return (
    <div ref={containerRef} className="chart" style={{ height: svgHeight }}>
      <svg
        ref={svgRef}
        className="chart__svg"
        width={width}
        height={svgHeight}
        viewBox={`0 0 ${width} ${svgHeight}`}
        role="img"
        aria-label={ariaSummary}
        tabIndex={0}
        data-plot-top={layout.top}
        data-plot-bottom={layout.bottom}
        data-plot-left={layout.left}
        data-plot-right={layout.right}
        data-domain-start={layout.domainStart}
        data-domain-end={layout.domainEnd}
        data-axis-min={layout.axis.min}
        data-axis-max={layout.axis.max}
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerLeave={onPointerLeave}
        onPointerCancel={onPointerLeave}
        onKeyDown={onKeyDown}
        onBlur={clearHover}
      >
        <defs>
          <linearGradient id={areaId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.18" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
          <pattern id={hatchId} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="8" className="chart__hatch" />
          </pattern>
        </defs>

        {hasLayout && (
          <>
            {layout.bandLayout.map((band) => (
              <g key={`band-${band.x}-${band.width}`}>
                <rect
                  x={band.x}
                  y={layout.top}
                  width={band.width}
                  height={layout.innerH}
                  className="chart__band"
                />
                {band.label && (
                  <text
                    x={band.labelX}
                    y={layout.top + 14}
                    textAnchor="middle"
                    className="chart__band-label"
                    data-micro="true"
                  >
                    {band.label}
                  </text>
                )}
              </g>
            ))}

            {layout.futureRect && layout.futureRect.width > 0 && (
              <>
                <rect
                  x={layout.futureRect.x}
                  y={layout.futureRect.y}
                  width={layout.futureRect.width}
                  height={layout.futureRect.height}
                  className="chart__future"
                />
                <rect
                  x={layout.futureRect.x}
                  y={layout.futureRect.y}
                  width={layout.futureRect.width}
                  height={layout.futureRect.height}
                  fill={`url(#${hatchId})`}
                />
                <text
                  x={layout.futureRect.x + 8}
                  y={layout.futureRect.y + 16}
                  className="chart__future-label"
                  data-micro="true"
                  style={{ display: layout.futureRect.width >= 120 ? undefined : 'none' }}
                >
                  SIN DATOS AÚN
                </text>
              </>
            )}

            {layout.milestoneLayout.map((marker) => (
              <g key={`${marker.label}-${marker.x}`}>
                <line
                  x1={marker.x}
                  x2={marker.x}
                  y1={layout.top}
                  y2={layout.bottom}
                  className="chart__milestone"
                />
                {isMobile ? (
                  <circle cx={marker.x} cy={layout.top + 4} r="3" className="chart__milestone-dot" />
                ) : (
                  <>
                    <rect
                      x={marker.labelX - marker.width / 2}
                      y={marker.y - 10}
                      width={marker.width}
                      height="20"
                      rx="6"
                      className="chart__milestone-label-bg"
                    />
                    <text
                      x={marker.labelX}
                      y={marker.y}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      className="chart__milestone-label"
                      data-micro="true"
                    >
                      {marker.label}
                    </text>
                  </>
                )}
              </g>
            ))}

            {layout.yTicks.map((tick) => (
              <g key={`y-${tick.value}`}>
                <line x1={layout.left} x2={layout.right} y1={tick.y} y2={tick.y} className="chart__grid-line" />
                <text
                  x={layout.left - 12}
                  y={tick.y}
                  textAnchor="end"
                  dominantBaseline="middle"
                  className="chart__axis-text"
                  data-axis="y"
                >
                  {formatValue(tick.value)}
                </text>
              </g>
            ))}

            {layout.refLineLayout.map((line) => (
              <g key={`ref-${line.value}`}>
                <line
                  x1={layout.left}
                  x2={layout.right}
                  y1={line.y}
                  y2={line.y}
                  className="chart__ref-line"
                />
                {line.label && (
                  <text
                    x={layout.right}
                    y={line.y - 6}
                    textAnchor="end"
                    className="chart__ref-label"
                  >
                    {line.label}
                  </text>
                )}
              </g>
            ))}

            <line
              x1={layout.left}
              x2={layout.right}
              y1={layout.bottom}
              y2={layout.bottom}
              className="chart__axis-line"
            />

            {layout.xTicks.map((tick) => (
              <text
                key={`x-${tick.day}`}
                x={tick.x}
                y={layout.bottom + 20}
                textAnchor="middle"
                className={`chart__axis-text${tick.future ? ' chart__axis-text--future' : ''}`}
                data-axis="x"
              >
                {tick.label}
              </text>
            ))}

            {layout.barLayout.map((bar) => (
              <rect
                key={`bar-${bar.date}`}
                x={bar.x - 4}
                y={bar.y}
                width="8"
                height={bar.height}
                rx="2"
                className="chart__bar"
              />
            ))}

            {layout.solidRuns.map((run, index) => (
              <g key={`area-${index}`}>
                <path
                  d={areaPath(run, layout.bottom)}
                  fill={`url(#${areaId})`}
                  className="chart__area"
                  style={{ opacity: drawn ? 1 : 0 }}
                />
                <path
                  d={linePath(run)}
                  pathLength={1}
                  className="chart__line"
                  style={{ strokeDasharray: 1, strokeDashoffset: drawn ? 0 : 1 }}
                />
              </g>
            ))}

            {layout.dashedRuns.map((run, index) => (
              <path key={`gap-${index}`} d={linePath(run)} className="chart__line chart__line--gap" />
            ))}

            {layout.plotted.length <= 60 &&
              layout.plotted.map((point) => (
                <circle
                  key={`dot-${point.date}`}
                  cx={point.x}
                  cy={point.y}
                  r="3.5"
                  className="chart__dot"
                />
              ))}

            {layout.single && (
              <text
                x={(layout.left + layout.right) / 2}
                y={layout.top + layout.innerH / 2 + 24}
                textAnchor="middle"
                className="chart__empty-note"
              >
                Historial en construcción · 1 día
              </text>
            )}

            {!layout.single && pvpr !== null && Number.isFinite(pvpr) && pvpr > 0 && (
              <g>
                <line
                  x1={layout.left}
                  x2={layout.right}
                  y1={layout.y(pvpr)}
                  y2={layout.y(pvpr)}
                  className="chart__pvpr"
                />
                <text
                  x={layout.right}
                  y={layout.y(pvpr) - 6}
                  textAnchor="end"
                  className="chart__pvpr-label"
                >
                  PVPR {formatPrice2(pvpr)}
                </text>
              </g>
            )}

            {hover && activePoint && (
              <>
                <line
                  x1={hover.x}
                  x2={hover.x}
                  y1={layout.top}
                  y2={layout.bottom}
                  className="chart__crosshair"
                />
                <circle cx={activePoint.x} cy={activePoint.y} r="5" className="chart__hover-dot" />
              </>
            )}
          </>
        )}

        {!hasLayout && series.length <= 1 && (
          <text x={width / 2} y={svgHeight / 2} textAnchor="middle" className="chart__empty-note">
            {emptyLabel}
          </text>
        )}
      </svg>

      {hover && activePoint && (
        <div
          ref={tooltipRef}
          className={`chart-tooltip${pinned ? ' is-pinned' : ''}`}
          style={{ left: tooltipLeft, transform: tooltipTransform }}
        >
          <div className="chart-tooltip__date">{formatFullDate(activePoint.date)}</div>
          <div className="chart-tooltip__price">{formatValue(activePoint.value)}</div>
          {activePrevious && (
            <div className="chart-tooltip__row">
              <span>vs. anterior</span>
              <strong
                className={
                  activePoint.value < activePrevious.value
                    ? 'is-down'
                    : activePoint.value > activePrevious.value
                      ? 'is-up'
                      : 'is-flat'
                }
              >
                {formatPercent(((activePoint.value - activePrevious.value) / activePrevious.value) * 100)}
              </strong>
            </div>
          )}
          {pvpr !== null && Number.isFinite(pvpr) && pvpr > 0 && (
            <div className="chart-tooltip__row">
              <span>PVPR</span>
              <strong>{formatPrice2(pvpr)}</strong>
            </div>
          )}
          {tooltipRows?.[activePoint.date]?.map((row) => (
            <div className="chart-tooltip__row" key={`${activePoint.date}-${row.label}`}>
              <span>{row.label}</span>
              <strong>{row.value}</strong>
            </div>
          ))}
          {activeBar && (
            <div className="chart-tooltip__row">
              <span>{barLabel}</span>
              <strong className="is-down">{formatBar(activeBar.value)}</strong>
            </div>
          )}
          {hover.milestone && <div className="chart-tooltip__hito">{hover.milestone}</div>}
        </div>
      )}

      <p className="visually-hidden" aria-live="polite">
        {liveText}
      </p>
    </div>
  )
}

function truncateLabel(value: string, max = 20): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

function MultiSeriesChart({
  seriesSet,
  milestones = [],
  refLines = [],
  height = 360,
  chartLabel = 'Comparación de precios',
  emptyLabel = 'Sin datos comparables',
  valueFormat,
  futureDays = 7,
}: PriceChartProps & { seriesSet: PriceChartSeries[] }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const width = useElementWidth(containerRef)
  const isMobile = useIsMobile()
  const [drawn, setDrawn] = useState(false)
  const [hover, setHover] = useState<{ date: string; x: number; y: number } | null>(null)
  const [activeDate, setActiveDate] = useState<string | null>(null)
  const [pinned, setPinned] = useState(false)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const [tooltipWidth, setTooltipWidth] = useState(0)

  const series = useMemo(
    () =>
      seriesSet.map((item) => ({
        ...item,
        points: normalizePoints(item.points),
        pricePoints: normalizePoints(item.pricePoints ?? item.points),
      })),
    [seriesSet]
  )

  const dates = useMemo(
    () => [...new Set(series.flatMap((item) => item.points.map((point) => point.date)))].sort(),
    [series]
  )

  useEffect(() => {
    const node = containerRef.current
    if (!node) return
    if (prefersReducedMotion()) {
      setDrawn(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setDrawn(true)
          observer.disconnect()
        }
      },
      { threshold: 0.3 }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!hover) return
    const node = tooltipRef.current
    if (!node) return
    const next = node.offsetWidth
    if (next && Math.abs(next - tooltipWidth) > 0.5) setTooltipWidth(next)
  }, [hover, tooltipWidth])

  const layout = useMemo(() => {
    const margin = isMobile
      ? { top: 40, right: 12, bottom: 36, left: 48 }
      : { top: 40, right: 24, bottom: 36, left: 64 }
    const innerW = Math.max(10, width - margin.left - margin.right)
    const innerH = Math.max(40, height - margin.top - margin.bottom)
    if (!dates.length) {
      return {
        margin,
        innerW,
        innerH,
        left: margin.left,
        right: margin.left + innerW,
        top: margin.top,
        bottom: margin.top + innerH,
        x: () => margin.left,
        y: () => margin.top,
        seriesLayouts: [],
        yTicks: [],
        xTicks: [],
        futureRect: null,
        domainStart: 0,
        domainEnd: 1,
        dataEnd: 0,
        single: false,
        milestoneLayout: [],
        refLineLayout: [],
        axis: buildAxis([]),
        dates: [],
        endLabels: [],
        empty: true,
      }
    }

    const days = dates.map(dayNumber).filter(Number.isFinite)
    const dataStart = days[0]
    const dataEnd = days[days.length - 1]
    const single = dates.length === 1
    const future = !single && dataEnd - dataStart < 30
    const domainStart = single ? dataStart - 1 : dataStart
    const domainEnd = single ? dataStart + 1 : future ? dataEnd + futureDays : dataEnd
    const span = Math.max(1, domainEnd - domainStart)

    const values = series.flatMap((item) => item.points.map((point) => point.value))
    for (const line of refLines) {
      if (Number.isFinite(line.value)) values.push(line.value)
    }
    const axis = buildAxis(values)
    const x = (day: number) => margin.left + ((day - domainStart) / span) * innerW
    const y = (value: number) =>
      margin.top + (1 - (value - axis.min) / (axis.max - axis.min || 1)) * innerH

    const seriesLayouts = series.map((item, index) => {
      const plotted = item.points.map((point) => ({
        ...point,
        day: dayNumber(point.date),
        x: x(dayNumber(point.date)),
        y: y(point.value),
      }))
      const gaps = plotted.slice(1).map((point, pointIndex) => {
        const previous = plotted[pointIndex]
        const gap = point.day - previous.day
        const typical = medianInterval(plotted.map((entry) => entry.day))
        return gap > typical * 1.5 && gap > 1
      })
      const solidRuns: { x: number; y: number }[][] = []
      const dashedRuns: { x: number; y: number }[][] = []
      let run: { x: number; y: number }[] = plotted.length
        ? [{ x: plotted[0].x, y: plotted[0].y }]
        : []
      for (let pointIndex = 1; pointIndex < plotted.length; pointIndex += 1) {
        if (gaps[pointIndex - 1]) {
          if (run.length > 1) solidRuns.push(run)
          dashedRuns.push([
            { x: plotted[pointIndex - 1].x, y: plotted[pointIndex - 1].y },
            { x: plotted[pointIndex].x, y: plotted[pointIndex].y },
          ])
          run = [{ x: plotted[pointIndex].x, y: plotted[pointIndex].y }]
        } else {
          run.push({ x: plotted[pointIndex].x, y: plotted[pointIndex].y })
        }
      }
      if (run.length > 1) solidRuns.push(run)
      const priceLookup = new Map(item.pricePoints.map((point) => [point.date, point.value]))
      return {
        ...item,
        index: index + 1,
        plotted,
        solidRuns,
        dashedRuns,
        priceLookup,
        last: plotted.length ? plotted[plotted.length - 1] : null,
      }
    })

    const yTicks = axis.ticks.map((tick) => ({ value: tick, y: y(tick) }))
    const xTicks = buildTimeTicks(Math.round(domainStart), Math.round(domainEnd)).map((day) => ({
      day,
      x: x(day),
      label: formatDayMonth(isoFromDay(day)),
      future: day > dataEnd + 0.001,
    }))
    const futureRect =
      future && dataEnd < domainEnd
        ? { x: x(dataEnd), y: margin.top, width: x(domainEnd) - x(dataEnd), height: innerH }
        : null

    const refLineLayout = refLines
      .filter((line) => Number.isFinite(line.value))
      .map((line) => ({ value: line.value, y: y(line.value), label: line.label || '' }))

    const milestoneLayout: { x: number; labelX: number; y: number; label: string; width: number }[] = []
    let lastRight = -Infinity
    for (const milestone of milestones) {
      const day = dayNumber(milestone.date)
      if (!Number.isFinite(day) || day < domainStart || day > domainEnd) continue
      const px = x(day)
      const labelWidth = Math.max(56, milestone.label.length * 6 + 16)
      let left = px - labelWidth / 2
      if (left < lastRight + 8) left = lastRight + 8
      if (left + labelWidth > margin.left + innerW) left = margin.left + innerW - labelWidth
      if (left < margin.left) left = margin.left
      lastRight = left + labelWidth
      milestoneLayout.push({
        x: px,
        labelX: left + labelWidth / 2,
        y: 14,
        label: milestone.label,
        width: labelWidth,
      })
    }

    const endLabels: {
      id: string
      index: number
      label: string
      x: number
      y: number
      anchor: 'start' | 'end'
    }[] = []
    let previousLabelY = -Infinity
    for (const item of [...seriesLayouts]
      .filter((entry) => entry.last)
      .sort((a, b) => (a.last as { y: number }).y - (b.last as { y: number }).y)) {
      const last = item.last as { x: number; y: number }
      const labelY = Math.min(
        margin.top + innerH - 2,
        Math.max(margin.top + 12, last.y, previousLabelY + 16)
      )
      previousLabelY = labelY
      const anchor: 'start' | 'end' = last.x > margin.left + innerW - 96 ? 'end' : 'start'
      endLabels.push({
        id: item.id,
        index: item.index,
        label: truncateLabel(item.label),
        x: anchor === 'end' ? last.x - 7 : last.x + 7,
        y: labelY,
        anchor,
      })
    }

    return {
      margin,
      innerW,
      innerH,
      left: margin.left,
      right: margin.left + innerW,
      top: margin.top,
      bottom: margin.top + innerH,
      x,
      y,
      seriesLayouts,
      yTicks,
      xTicks,
      futureRect,
      domainStart,
      domainEnd,
      dataEnd,
      single,
      milestoneLayout,
      refLineLayout,
      axis,
      dates,
      endLabels,
      empty: false,
    }
  }, [series, dates, width, height, isMobile, milestones, refLines, futureDays])

  const pointFromPointer = (clientX: number, clientY: number) => {
    const svg = containerRef.current?.querySelector('svg')
    if (!svg || layout.empty) return
    const rect = svg.getBoundingClientRect()
    const px = Math.min(Math.max(clientX - rect.left, layout.left), layout.right)
    const py = clientY - rect.top
    const ratio = (px - layout.left) / Math.max(1, layout.innerW)
    const day = layout.domainStart + ratio * (layout.domainEnd - layout.domainStart)
    let nearest = layout.dates[0]
    let bestDistance = Infinity
    for (const date of layout.dates) {
      const distance = Math.abs(dayNumber(date) - day)
      if (distance < bestDistance) {
        bestDistance = distance
        nearest = date
      }
    }
    setHover({
      date: nearest,
      x: layout.x(dayNumber(nearest)),
      y: Math.min(Math.max(py, layout.top), layout.bottom),
    })
    setActiveDate(nearest)
  }

  const clearHover = () => {
    setHover(null)
    setActiveDate(null)
    setPinned(false)
  }

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    const coarse = event.pointerType === 'touch' || event.pointerType === 'pen'
    if (coarse) {
      if (pinned) {
        clearHover()
        return
      }
      pointFromPointer(event.clientX, event.clientY)
      setPinned(true)
      return
    }
    pointFromPointer(event.clientX, event.clientY)
  }

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const coarse = event.pointerType === 'touch' || event.pointerType === 'pen'
    if (pinned || coarse) return
    pointFromPointer(event.clientX, event.clientY)
  }

  const onPointerLeave = () => {
    if (!pinned) clearHover()
  }

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (layout.empty) return
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const current = activeDate ? layout.dates.indexOf(activeDate) : layout.dates.length - 1
    const next = Math.min(
      layout.dates.length - 1,
      Math.max(0, current + (event.key === 'ArrowRight' ? 1 : -1))
    )
    const date = layout.dates[next]
    setActiveDate(date)
    setHover({
      date,
      x: layout.x(dayNumber(date)),
      y: layout.top + layout.innerH / 2,
    })
  }

  const formatValue = valueFormat ?? ((value: number) => String(value))
  const activeRows = activeDate
    ? layout.seriesLayouts
        .map((item) => {
          const point = item.plotted.find((entry) => entry.date === activeDate)
          if (!point) return null
          return {
            id: item.id,
            index: item.index,
            label: item.label,
            value: point.value,
            price: item.priceLookup.get(activeDate) ?? point.value,
          }
        })
        .filter((row): row is NonNullable<typeof row> => row !== null)
        .sort((a, b) => a.price - b.price)
    : []

  const ariaSummary = useMemo(() => {
    if (layout.empty) return emptyLabel
    return `${chartLabel}. ${series.length} PCs. Del ${formatDayMonth(
      dates[0]
    )} al ${formatDayMonth(dates[dates.length - 1])}.`
  }, [chartLabel, dates, emptyLabel, layout.empty, series.length])

  const liveText = activeDate
    ? `${formatFullDate(activeDate)}: ${activeRows
        .map((row) => `${row.label}, ${formatValue(row.value)}`)
        .join('; ')}`
    : ''

  const tooltipPad = 8
  const tooltipHalf = (tooltipWidth || 230) / 2
  let tooltipLeft = 0
  let tooltipTransform = 'translateX(-50%)'
  if (hover) {
    tooltipLeft = hover.x
    if (hover.x - tooltipHalf < tooltipPad) {
      tooltipLeft = tooltipPad
      tooltipTransform = 'translateX(0)'
    } else if (hover.x + tooltipHalf > width - tooltipPad) {
      tooltipLeft = width - tooltipPad
      tooltipTransform = 'translateX(-100%)'
    }
  }

  if (!width) {
    return <div ref={containerRef} className="chart compare-chart" style={{ height }} aria-hidden="true" />
  }

  return (
    <div ref={containerRef} className="chart compare-chart" style={{ height }}>
      <svg
        className="chart__svg"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaSummary}
        tabIndex={0}
        data-plot-top={layout.top}
        data-plot-bottom={layout.bottom}
        data-plot-left={layout.left}
        data-plot-right={layout.right}
        data-domain-start={layout.domainStart}
        data-domain-end={layout.domainEnd}
        data-axis-min={layout.axis.min}
        data-axis-max={layout.axis.max}
        data-compare-chart="true"
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerLeave={onPointerLeave}
        onPointerCancel={onPointerLeave}
        onKeyDown={onKeyDown}
        onBlur={clearHover}
      >
        {!layout.empty && (
          <>
            {layout.futureRect && layout.futureRect.width > 0 && (
              <rect
                x={layout.futureRect.x}
                y={layout.futureRect.y}
                width={layout.futureRect.width}
                height={layout.futureRect.height}
                className="chart__future"
              />
            )}

            {layout.milestoneLayout.map((marker) => (
              <g key={`${marker.label}-${marker.x}`}>
                <line
                  x1={marker.x}
                  x2={marker.x}
                  y1={layout.top}
                  y2={layout.bottom}
                  className="chart__milestone"
                />
                {isMobile ? (
                  <circle cx={marker.x} cy={layout.top + 4} r="3" className="chart__milestone-dot" />
                ) : (
                  <>
                    <rect
                      x={marker.labelX - marker.width / 2}
                      y={marker.y - 10}
                      width={marker.width}
                      height="20"
                      rx="6"
                      className="chart__milestone-label-bg"
                    />
                    <text
                      x={marker.labelX}
                      y={marker.y}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      className="chart__milestone-label"
                      data-micro="true"
                    >
                      {marker.label}
                    </text>
                  </>
                )}
              </g>
            ))}

            {layout.yTicks.map((tick) => (
              <g key={`y-${tick.value}`}>
                <line
                  x1={layout.left}
                  x2={layout.right}
                  y1={tick.y}
                  y2={tick.y}
                  className="chart__grid-line"
                />
                <text
                  x={layout.left - 12}
                  y={tick.y}
                  textAnchor="end"
                  dominantBaseline="middle"
                  className="chart__axis-text"
                  data-axis="y"
                >
                  {formatValue(tick.value)}
                </text>
              </g>
            ))}

            {layout.refLineLayout.map((line) => (
              <g key={`ref-${line.value}`}>
                <line
                  x1={layout.left}
                  x2={layout.right}
                  y1={line.y}
                  y2={line.y}
                  className="chart__ref-line"
                />
                {line.label && (
                  <text
                    x={layout.right}
                    y={line.y - 6}
                    textAnchor="end"
                    className="chart__ref-label"
                  >
                    {line.label}
                  </text>
                )}
              </g>
            ))}

            <line
              x1={layout.left}
              x2={layout.right}
              y1={layout.bottom}
              y2={layout.bottom}
              className="chart__axis-line"
            />

            {layout.xTicks.map((tick) => (
              <text
                key={`x-${tick.day}`}
                x={tick.x}
                y={layout.bottom + 20}
                textAnchor="middle"
                className={`chart__axis-text${tick.future ? ' chart__axis-text--future' : ''}`}
                data-axis="x"
              >
                {tick.label}
              </text>
            ))}

            {layout.dates.length <= 60 &&
              layout.seriesLayouts.flatMap((item) =>
                item.plotted.map((point) => (
                  <circle
                    key={`dot-${item.id}-${point.date}`}
                    cx={point.x}
                    cy={point.y}
                    r="2.8"
                    className={`compare-chart__dot is-${item.index}`}
                  />
                ))
              )}

            {layout.seriesLayouts.map((item) => (
              <g key={`series-${item.id}`} data-series-id={item.id}>
                {item.solidRuns.map((run, runIndex) => (
                  <path
                    key={`solid-${item.id}-${runIndex}`}
                    d={linePath(run)}
                    className={`compare-chart__line is-${item.index}`}
                    style={{ opacity: drawn ? 1 : 0 }}
                    data-first-value={item.plotted[0]?.value ?? ''}
                  />
                ))}
                {item.dashedRuns.map((run, runIndex) => (
                  <path
                    key={`gap-${item.id}-${runIndex}`}
                    d={linePath(run)}
                    className={`compare-chart__line compare-chart__line--gap is-${item.index}`}
                  />
                ))}
              </g>
            ))}

            {layout.endLabels.map((label) => (
              <text
                key={`label-${label.id}`}
                x={label.x}
                y={label.y}
                textAnchor={label.anchor}
                dominantBaseline="middle"
                className={`compare-chart__end-label is-${label.index}`}
                data-compare-label={label.id}
              >
                {label.label}
              </text>
            ))}

            {activeDate && activeRows.length > 0 && (
              <>
                <line
                  x1={layout.x(dayNumber(activeDate))}
                  x2={layout.x(dayNumber(activeDate))}
                  y1={layout.top}
                  y2={layout.bottom}
                  className="chart__crosshair"
                />
                {activeRows.map((row) => {
                  const point = layout.seriesLayouts
                    .find((item) => item.id === row.id)
                    ?.plotted.find((entry) => entry.date === activeDate)
                  return point ? (
                    <circle
                      key={`hover-${row.id}`}
                      cx={point.x}
                      cy={point.y}
                      r="4.5"
                      className={`compare-chart__hover-dot is-${row.index}`}
                    />
                  ) : null
                })}
              </>
            )}
          </>
        )}

        {layout.empty && (
          <text x={width / 2} y={height / 2} textAnchor="middle" className="chart__empty-note">
            {emptyLabel}
          </text>
        )}
      </svg>

      {hover && activeDate && activeRows.length > 0 && (
        <div
          ref={tooltipRef}
          className={`chart-tooltip compare-chart-tooltip${pinned ? ' is-pinned' : ''}`}
          style={{ left: tooltipLeft, transform: tooltipTransform }}
        >
          <div className="chart-tooltip__date">{formatFullDate(activeDate)}</div>
          {activeRows.map((row) => (
            <div className="compare-chart-tooltip__row" key={row.id}>
              <span className={`compare-legend__swatch is-${row.index}`} aria-hidden="true" />
              <span className="compare-chart-tooltip__name">{row.label}</span>
              <strong>{formatPrice2(row.price)}</strong>
            </div>
          ))}
        </div>
      )}

      <p className="visually-hidden" aria-live="polite">
        {liveText}
      </p>
    </div>
  )
}

export default function PriceChart(props: PriceChartProps) {
  if (props.seriesSet && props.seriesSet.length > 0) {
    return <MultiSeriesChart {...props} seriesSet={props.seriesSet} />
  }
  return <SingleSeriesChart {...props} />
}
