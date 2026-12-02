import { formatDayMonth, formatNumber } from './format'

export type AnalysisPattern = 'rebaja-real' | 'subio-y-bajo' | 'subio' | 'sin-movimiento'

export interface AnalysisScrape {
  date: string
  basket: number
  index: number | null
  cheaperPct: number
  equalPct: number
  expensivePct: number
  cheaperCount: number
  equalCount: number
  expensiveCount: number
  pvprMedianoBajo: number | null
  skusConPvpr: number
}

export interface AnalysisSku {
  sku: string
  name: string
  shortName: string
  brand: string
  url: string
  basePrice: number
  minPrice: number
  maxPrice: number
  lastPrice: number | null
  bfPrice: number | null
  cmPrice: number | null
  lastPrePrice: number | null
  minPrePrice: number | null
  campaignMinPrice: number | null
  changeBfPct: number | null
  changeCmPct: number | null
  changeLastPct: number | null
  rebajaReal: boolean
  subidaPrevia: boolean
  pattern: AnalysisPattern
  reductionPct: number | null
  pvprBase: number | null
  pvprLast: number | null
}

export interface AnalysisMovement {
  sku: string
  name: string
  shortName: string
  brand: string
  basePrice: number
  price: number
  deltaAbs: number
  changePct: number
  reductionPct?: number
}

export interface AnalysisBrand {
  brand: string
  n: number
  medianChangePct: number | null
  fallingPct: number
}

export interface AnalysisPatternStat {
  count: number
  pct: number
}

export interface AnalysisVerdict {
  label: string
  index: number | null
  basket: number
  reason: string
}

export interface AnalysisSummary {
  verdict: AnalysisVerdict
  bfDate: string
  cmDate: string
  lastDate: string | null
  indexBf: number | null
  indexCm: number | null
  indexLast: number | null
  patterns: Record<AnalysisPattern, AnalysisPatternStat>
  patternTotal: number
  topReductions: AnalysisMovement[]
  topRises: AnalysisMovement[]
  subioYBajo: AnalysisMovement[]
  brands: AnalysisBrand[]
  pvprChanged: number
  pvprComparable: number
  pvprBase: number | null
  pvprBf: number | null
  pvprLast: number | null
}

export interface Analysis {
  generatedAt: string
  baseline: string | null
  campaign: { start: string; end: string }
  scrapes: AnalysisScrape[]
  missingDates: string[]
  skus: AnalysisSku[]
  summary: AnalysisSummary
}

const oneDecimal = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

const indexFormat = new Intl.NumberFormat('es-ES', {
  maximumFractionDigits: 1,
})

export function formatIndexValue(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return indexFormat.format(value)
}

export function formatSignedPercentValue(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const sign = value > 0 ? '+' : value < 0 ? '\u2212' : ''
  return `${sign}${oneDecimal.format(Math.abs(value))}\u202f%`
}

export function formatShareValue(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `${oneDecimal.format(Math.abs(value))}\u202f%`
}

export function formatMissingDays(dates: string[]): string {
  if (!dates.length) return ''
  return `Sin datos los días ${dates.join(' y ')}.`
}

export function verdictSentence(analysis: Analysis): string {
  const verdict = analysis.summary.verdict
  const base = analysis.baseline ? formatDayMonth(analysis.baseline) : 'la base'
  const basket = formatNumber(verdict.basket)
  const index = verdict.index

  if (verdict.label === 'Datos insuficientes' || index === null) {
    return `No hay una base suficiente para juzgar la campaña. ${verdict.reason}`.trim()
  }

  const delta = index - 100
  const amount = oneDecimal.format(Math.abs(delta))

  if (verdict.label === 'Bajada generalizada') {
    return `En Black Friday, la cesta de ${basket} PCs comparables bajó un ${amount} % de mediana frente al ${base}. La rebaja fue generalizada.`
  }
  if (verdict.label === 'Bajada moderada') {
    return `En Black Friday, la cesta de ${basket} PCs comparables bajó un ${amount} % de mediana frente al ${base}. La rebaja existió, pero fue moderada.`
  }
  if (verdict.label === 'Los precios subieron') {
    return `En Black Friday, la cesta de ${basket} PCs comparables subió un ${amount} % de mediana frente al ${base}. Los precios no bajaron.`
  }
  return `En Black Friday, la cesta de ${basket} PCs comparables se movió un ${amount} % de mediana frente al ${base}. No hay una rebaja generalizada.`
}

const DATA_BASE = import.meta.env.BASE_URL

export async function loadAnalysis(): Promise<Analysis> {
  const response = await fetch(`${DATA_BASE}data/analysis.json`, { cache: 'no-cache' })
  if (!response.ok) {
    throw new Error(`No se pudo cargar analysis.json (HTTP ${response.status})`)
  }
  const parsed = (await response.json()) as Analysis
  if (!parsed || !Array.isArray(parsed.scrapes) || !parsed.summary) {
    throw new Error('analysis.json no tiene el formato esperado')
  }
  return parsed
}
