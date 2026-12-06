import { parseISO } from './format'
import { median } from './scale'
import type { CatalogParams } from './router'

export interface Attributes {
  cpu: string
  ram: string
  ssd: string
  marca: string
}

export interface Product {
  sku: string
  name: string
  shortName: string
  url: string
  currentPrice: number | null
  pvpr: number | null
  discountPvpr: number | null
  prevPrice: number | null
  prevDate: string | null
  deltaAbs: number | null
  deltaPct: number | null
  habitualPrice: number | null
  deltaHabitual: number | null
  deltaHabitualPct: number | null
  sameSince: string | null
  previousPrice: number | null
  recentChangePct: number | null
  recentDropPct: number | null
  minPriceHistorico: number | null
  maxPriceHistorico: number | null
  firstPrice: number | null
  lastPrice: number | null
  totalRegistros: number
  numDiasHistorial: number
  availability: string
  availabilityShort: string
  attributes: Attributes
  cpuFamily: string
  firstSeen: string | null
  lastSeen: string | null
  isNew: boolean
  isDiscontinued: boolean
  lastUpdated: string | null
  sparkline: number[]
}

export type HistoryMap = Record<string, [string, number][]>

export interface Scrape {
  date: string
  time: string
  skus: number
  withPrice: number
  median: number | null
  drops: number
  matchedMedianChange: number | null
}

export interface Meta {
  generatedAt: string
  lastScrape: string | null
  lastScrapeTime: string
  scrapes: Scrape[]
  totals: {
    entries: number
    active: number
    discontinued: number
    withPrice: number
    withPvpr: number
  }
}

export interface ValidationReport {
  status: string
  checkedAt: string
  scrapes: { date: string; skus: number }[]
  errors: string[]
  warnings: string[]
}

export interface Dataset {
  products: Product[]
  history: HistoryMap
  meta: Meta
  validation: ValidationReport | null
}

export type SortKey =
  | 'recent-drop'
  | 'recent-rise'
  | 'price-asc'
  | 'price-desc'
  | 'pvpr-discount'
  | 'near-min'
  | 'name'

export const SORT_LABELS: Record<SortKey, string> = {
  'recent-drop': 'Mayor bajada reciente',
  'recent-rise': 'Mayor subida reciente',
  'price-asc': 'Precio: menor a mayor',
  'price-desc': 'Precio: mayor a menor',
  'pvpr-discount': 'Mayor diferencia vs PVPR',
  'near-min': 'Más cerca del mínimo histórico',
  name: 'Nombre A–Z',
}

export const SORT_ORDER: SortKey[] = [
  'recent-drop',
  'recent-rise',
  'price-asc',
  'price-desc',
  'pvpr-discount',
  'near-min',
  'name',
]

const SORT_PARAM_TO_KEY: Record<string, SortKey> = {
  drop: 'recent-drop',
  rise: 'recent-rise',
  'price-asc': 'price-asc',
  'price-desc': 'price-desc',
  pvpr: 'pvpr-discount',
  'near-min': 'near-min',
  name: 'name',
  'recent-drop': 'recent-drop',
  'recent-rise': 'recent-rise',
  'pvpr-discount': 'pvpr-discount',
}

const SORT_KEY_TO_PARAM: Record<SortKey, string> = {
  'recent-drop': 'drop',
  'recent-rise': 'rise',
  'price-asc': 'price-asc',
  'price-desc': 'price-desc',
  'pvpr-discount': 'pvpr',
  'near-min': 'near-min',
  name: 'name',
}

/** Traduce `sort` de la URL a la clave interna; los valores raros se ignoran. */
export function sortFromParam(value: string | undefined, fallback: SortKey): SortKey {
  return value && SORT_PARAM_TO_KEY[value] ? SORT_PARAM_TO_KEY[value] : fallback
}

export function sortToParam(value: SortKey): string {
  return SORT_KEY_TO_PARAM[value]
}

export interface Filters {
  search: string
  minPrice: string
  maxPrice: string
  cpuFamilies: string[]
  rams: string[]
  ssds: string[]
  brands: string[]
  onlyDiscount: boolean
  onlyMin: boolean
  onlyRecentDrop: boolean
  onlyFavorites: boolean
  showDiscontinued: boolean
}

export const initialFilters: Filters = {
  search: '',
  minPrice: '',
  maxPrice: '',
  cpuFamilies: [],
  rams: [],
  ssds: [],
  brands: [],
  onlyDiscount: false,
  onlyMin: false,
  onlyRecentDrop: false,
  onlyFavorites: false,
  showDiscontinued: false,
}

/** Un movimiento solo cuenta si supera ambos umbrales (ruido fuera). */
export const SIGNIFICANT_ABS = 1
export const SIGNIFICANT_PCT = 0.5

export function isSignificantMovement(
  abs: number | null | undefined,
  pct: number | null | undefined
): boolean {
  if (abs === null || abs === undefined || !Number.isFinite(abs)) return false
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return false
  return Math.abs(abs) >= SIGNIFICANT_ABS && Math.abs(pct) >= SIGNIFICANT_PCT
}

export type MovementTrend = 'down' | 'up' | 'flat'

/** Signo del último movimiento, o neutro si es ruido / no hay variación. */
export function movementTrend(
  abs: number | null | undefined,
  pct: number | null | undefined
): MovementTrend {
  if (!isSignificantMovement(abs, pct)) return 'flat'
  return (pct as number) < 0 ? 'down' : (pct as number) > 0 ? 'up' : 'flat'
}

export function significantDropCount(products: Product[]): number {
  return products.filter(
    (product) =>
      !product.isDiscontinued &&
      product.deltaHabitual !== null &&
      product.deltaHabitualPct !== null &&
      product.deltaHabitual <= -SIGNIFICANT_ABS &&
      product.deltaHabitualPct <= -SIGNIFICANT_PCT
  ).length
}

export function defaultSort(products: Product[], scrapes: Scrape[]): SortKey {
  if (scrapes.length < 2) return 'price-asc'
  return significantDropCount(products) >= 5 ? 'recent-drop' : 'price-asc'
}

const DATA_BASE = import.meta.env.BASE_URL

export async function loadDataset(): Promise<Dataset> {
  const [pricesResponse, historyResponse, metaResponse, validationResponse] = await Promise.all([
    fetch(`${DATA_BASE}data/prices.json`, { cache: 'no-cache' }),
    fetch(`${DATA_BASE}data/history.json`, { cache: 'no-cache' }).catch(() => null),
    fetch(`${DATA_BASE}data/meta.json`, { cache: 'no-cache' }).catch(() => null),
    fetch(`${DATA_BASE}data/validation.json`, { cache: 'no-cache' }).catch(() => null),
  ])
  if (!pricesResponse.ok) {
    throw new Error(`No se pudo cargar prices.json (HTTP ${pricesResponse.status})`)
  }
  const products = (await pricesResponse.json()) as Product[]
  if (!Array.isArray(products)) throw new Error('prices.json no tiene el formato esperado')

  let history: HistoryMap = {}
  if (historyResponse && historyResponse.ok) {
    try {
      const parsed: unknown = await historyResponse.json()
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        history = parsed as HistoryMap
      }
    } catch {
      history = {}
    }
  }

  let meta: Meta | null = null
  if (metaResponse && metaResponse.ok) {
    try {
      meta = (await metaResponse.json()) as Meta
    } catch {
      meta = null
    }
  }

  if (!meta) {
    const scrapes = deriveScrapes(history)
    const active = products.filter((product) => !product.isDiscontinued)
    const last = scrapes[scrapes.length - 1]
    meta = {
      generatedAt: new Date().toISOString(),
      lastScrape: last ? last.date : null,
      lastScrapeTime: last ? last.time : '',
      scrapes,
      totals: {
        entries: products.length,
        active: active.length,
        discontinued: products.length - active.length,
        withPrice: active.filter((product) => product.currentPrice !== null).length,
        withPvpr: products.filter((product) => product.pvpr !== null).length,
      },
    }
  }

  let validation: ValidationReport | null = null
  if (validationResponse && validationResponse.ok) {
    try {
      const parsed: unknown = await validationResponse.json()
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const candidate = parsed as Partial<ValidationReport>
        validation = {
          status: typeof candidate.status === 'string' ? candidate.status : 'error',
          checkedAt: typeof candidate.checkedAt === 'string' ? candidate.checkedAt : '',
          scrapes: Array.isArray(candidate.scrapes)
            ? candidate.scrapes.filter(
                (item): item is { date: string; skus: number } =>
                  Boolean(item) &&
                  typeof item === 'object' &&
                  typeof (item as { date?: unknown }).date === 'string' &&
                  typeof (item as { skus?: unknown }).skus === 'number'
              )
            : [],
          errors: Array.isArray(candidate.errors)
            ? candidate.errors.filter((item): item is string => typeof item === 'string')
            : [],
          warnings: Array.isArray(candidate.warnings)
            ? candidate.warnings.filter((item): item is string => typeof item === 'string')
            : [],
        }
      }
    } catch {
      validation = null
    }
  }

  return { products, history, meta, validation }
}

function deriveScrapes(history: HistoryMap): Scrape[] {
  const byDate = new Map<string, number[]>()
  const drops = new Map<string, number>()
  for (const series of Object.values(history)) {
    if (!Array.isArray(series)) continue
    let previous: number | null = null
    for (const entry of series) {
      const date = String(entry[0]).slice(0, 10)
      const price = Number(entry[1])
      if (!Number.isFinite(price)) continue
      if (!byDate.has(date)) byDate.set(date, [])
      byDate.get(date)!.push(price)
      if (previous !== null && price < previous) drops.set(date, (drops.get(date) || 0) + 1)
      previous = price
    }
  }
  return [...byDate.keys()].sort().map((date) => ({
    date,
    time: '',
    skus: byDate.get(date)!.length,
    withPrice: byDate.get(date)!.length,
    median: median(byDate.get(date)!),
    drops: drops.get(date) || 0,
    matchedMedianChange: null,
  }))
}

export function activeProducts(products: Product[]): Product[] {
  return products.filter((product) => !product.isDiscontinued)
}

export function isAtHistoricalMin(product: Product): boolean {
  // Mínimo histórico real: al menos 7 días observados, dos precios distintos y
  // el precio actual por debajo de todas las observaciones anteriores.
  if (product.numDiasHistorial < 7) return false
  if (product.currentPrice === null || product.minPriceHistorico === null) return false
  if (product.maxPriceHistorico === null) return false
  if (product.maxPriceHistorico <= product.minPriceHistorico + 0.005) return false
  if (product.currentPrice > product.minPriceHistorico + 0.005) return false
  if (product.prevPrice === null || product.currentPrice >= product.prevPrice - 0.005) return false
  return true
}

export function specLine(product: Product): string {
  const cpu = product.attributes.cpu.replace(/^(AMD|Intel)\s+/i, '').replace(/\s+/g, ' ').trim()
  const ram = product.attributes.ram.replace(/\s+(RAM|DDR\d?)$/i, '').trim()
  const ssd = product.attributes.ssd
    .replace(/\s+(SSD|NVMe|M\.2|HDD)$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  return [cpu, ram, ssd].filter(Boolean).join(' · ') || 'PC de sobremesa'
}

interface PassOptions {
  skip?: 'cpuFamilies' | 'rams' | 'ssds' | 'brands'
  brandTotals?: Map<string, number>
}

export const OTHER_BRANDS = 'Otras'

/** Número de PCs por marca en el universo completo del catálogo. */
export function brandTotals(products: Product[]): Map<string, number> {
  const totals = new Map<string, number>()
  for (const product of products) {
    const brand = product.attributes.marca
    if (!brand) continue
    totals.set(brand, (totals.get(brand) || 0) + 1)
  }
  return totals
}

function matchesBrandFilter(
  product: Product,
  selected: string[],
  totals?: Map<string, number>
): boolean {
  const brand = product.attributes.marca
  if (!brand) return false
  if (selected.includes(brand)) return true
  if (!selected.includes(OTHER_BRANDS) || !totals) return false
  return (totals.get(brand) || 0) < 3
}

function numeric(value: string): number | null {
  const text = value.trim().replace(',', '.')
  if (!text) return null
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : null
}

export function passesFilters(
  product: Product,
  filters: Filters,
  favorites: Set<string>,
  options: PassOptions = {}
): boolean {
  if (!filters.showDiscontinued && product.isDiscontinued) return false
  if (filters.onlyFavorites && !favorites.has(product.sku)) return false

  const search = filters.search.trim().toLowerCase()
  if (search) {
    const haystack = `${product.name} ${product.shortName} ${product.attributes.cpu} ${product.attributes.marca}`.toLowerCase()
    if (!haystack.includes(search)) return false
  }

  const minPrice = numeric(filters.minPrice)
  const maxPrice = numeric(filters.maxPrice)
  if (minPrice !== null && (product.currentPrice === null || product.currentPrice < minPrice)) return false
  if (maxPrice !== null && (product.currentPrice === null || product.currentPrice > maxPrice)) return false

  if (options.skip !== 'cpuFamilies' && filters.cpuFamilies.length) {
    if (!filters.cpuFamilies.includes(product.cpuFamily)) return false
  }
  if (options.skip !== 'rams' && filters.rams.length) {
    if (!filters.rams.includes(product.attributes.ram)) return false
  }
  if (options.skip !== 'ssds' && filters.ssds.length) {
    if (!filters.ssds.includes(product.attributes.ssd)) return false
  }
  if (options.skip !== 'brands' && filters.brands.length) {
    if (!matchesBrandFilter(product, filters.brands, options.brandTotals)) return false
  }

  if (filters.onlyDiscount && !(product.discountPvpr !== null && product.discountPvpr > 0)) return false
  if (filters.onlyMin && !isAtHistoricalMin(product)) return false
  if (
    filters.onlyRecentDrop &&
    !(product.deltaHabitualPct !== null && product.deltaHabitualPct < 0)
  ) {
    return false
  }
  return true
}

export function filterProducts(
  products: Product[],
  filters: Filters,
  favorites: Set<string>
): Product[] {
  const totals = brandTotals(products)
  return products.filter((product) =>
    passesFilters(product, filters, favorites, { brandTotals: totals })
  )
}

export function sortProducts(products: Product[], sort: SortKey): Product[] {
  const sorted = [...products]
  sorted.sort((a, b) => {
    switch (sort) {
      case 'recent-drop':
        return (a.deltaHabitualPct ?? Infinity) - (b.deltaHabitualPct ?? Infinity)
      case 'recent-rise':
        return (b.deltaHabitualPct ?? -Infinity) - (a.deltaHabitualPct ?? -Infinity)
      case 'price-asc':
        return (a.currentPrice ?? Infinity) - (b.currentPrice ?? Infinity)
      case 'price-desc':
        return (b.currentPrice ?? -Infinity) - (a.currentPrice ?? -Infinity)
      case 'pvpr-discount':
        return (b.discountPvpr ?? -1) - (a.discountPvpr ?? -1)
      case 'near-min': {
        const score = (product: Product) => {
          if (product.currentPrice === null || product.minPriceHistorico === null) return Infinity
          if (product.numDiasHistorial < 2) return Infinity
          return (product.currentPrice - product.minPriceHistorico) / Math.max(1, product.minPriceHistorico)
        }
        return score(a) - score(b)
      }
      case 'name':
      default:
        return a.shortName.localeCompare(b.shortName, 'es')
    }
  })
  return sorted
}

export const CPU_FAMILY_ORDER = [
  'Ryzen 5',
  'Ryzen 7',
  'Ryzen 9',
  'Core i3',
  'Core i5',
  'Core i7',
  'Core i9',
  'Core Ultra 5',
  'Core Ultra 7',
  'Core Ultra 9',
]

function storageScore(value: string): number {
  const match = value.match(/(\d+(?:[.,]\d+)?)\s*(TB|GB)/i)
  if (!match) return 0
  const size = Number(match[1].replace(',', '.'))
  return match[2].toUpperCase() === 'TB' ? size * 1024 : size
}

export interface FilterOption {
  value: string
  count: number
}

export type FilterGroup = 'cpuFamilies' | 'rams' | 'ssds' | 'brands'

export function filterOptions(
  products: Product[],
  filters: Filters,
  favorites: Set<string>,
  group: FilterGroup
): FilterOption[] {
  const totals = brandTotals(products)
  const base = products.filter((product) =>
    passesFilters(product, filters, favorites, { skip: group, brandTotals: totals })
  )
  const counts = new Map<string, number>()
  for (const product of base) {
    const value =
      group === 'cpuFamilies'
        ? product.cpuFamily
        : group === 'rams'
          ? product.attributes.ram
          : group === 'ssds'
            ? product.attributes.ssd
            : product.attributes.marca
    if (!value) continue
    counts.set(value, (counts.get(value) || 0) + 1)
  }

  const values = new Set<string>()
  for (const product of products) {
    const value =
      group === 'cpuFamilies'
        ? product.cpuFamily
        : group === 'rams'
          ? product.attributes.ram
          : group === 'ssds'
            ? product.attributes.ssd
            : product.attributes.marca
    if (value) values.add(value)
  }

  const list = [...values].map((value) => ({ value, count: counts.get(value) || 0 }))
  if (group === 'cpuFamilies') {
    return list
      .filter((option) => CPU_FAMILY_ORDER.includes(option.value))
      .sort((a, b) => CPU_FAMILY_ORDER.indexOf(a.value) - CPU_FAMILY_ORDER.indexOf(b.value))
  }
  if (group === 'rams' || group === 'ssds') {
    return list.sort((a, b) => storageScore(a.value) - storageScore(b.value) || a.value.localeCompare(b.value))
  }
  if (group === 'brands') {
    const main = list.filter((option) => (totals.get(option.value) || 0) >= 3)
    const rest = list.filter((option) => (totals.get(option.value) || 0) < 3)
    if (rest.length) {
      main.push({
        value: OTHER_BRANDS,
        count: rest.reduce((sum, option) => sum + option.count, 0),
      })
    }
    return main.sort((a, b) => {
      if (a.value === OTHER_BRANDS) return 1
      if (b.value === OTHER_BRANDS) return -1
      return a.value.localeCompare(b.value, 'es')
    })
  }
  return list.sort((a, b) => a.value.localeCompare(b.value, 'es'))
}

export function countActiveFilters(filters: Filters): number {
  let count = 0
  if (filters.search.trim()) count += 1
  if (filters.minPrice.trim() || filters.maxPrice.trim()) count += 1
  count += filters.cpuFamilies.length
  count += filters.rams.length
  count += filters.ssds.length
  count += filters.brands.length
  if (filters.onlyDiscount) count += 1
  if (filters.onlyMin) count += 1
  if (filters.onlyRecentDrop) count += 1
  if (filters.onlyFavorites) count += 1
  if (filters.showDiscontinued) count += 1
  return count
}

export interface FilterValueSets {
  cpuFamilies: Set<string>
  rams: Set<string>
  ssds: Set<string>
  brands: Set<string>
}

export function catalogValueSets(products: Product[]): FilterValueSets {
  const sets: FilterValueSets = {
    cpuFamilies: new Set(),
    rams: new Set(),
    ssds: new Set(),
    brands: new Set(),
  }
  for (const product of products) {
    if (product.cpuFamily) sets.cpuFamilies.add(product.cpuFamily)
    if (product.attributes.ram) sets.rams.add(product.attributes.ram)
    if (product.attributes.ssd) sets.ssds.add(product.attributes.ssd)
    if (product.attributes.marca) sets.brands.add(product.attributes.marca)
  }
  const totals = brandTotals(products)
  if ([...totals.values()].some((count) => count < 3)) sets.brands.add(OTHER_BRANDS)
  return sets
}

function knownValues(values: string[] | undefined, known?: Set<string>): string[] {
  if (!values?.length) return []
  const unique = [...new Set(values.filter(Boolean))]
  return known ? unique.filter((value) => known.has(value)) : unique
}

function integerPrice(value: string): number | undefined {
  const parsed = numeric(value)
  return parsed !== null && Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined
}

/**
 * Restaura el estado completo de filtros desde la URL. Los valores que no
 * existen en el catálogo (por ejemplo cpu=Nada) se descartan.
 */
export function filtersFromCatalogParams(
  params: CatalogParams,
  known?: FilterValueSets
): Filters {
  const next: Filters = { ...initialFilters }
  if (params.q) next.search = params.q
  if (params.min !== undefined) next.minPrice = String(params.min)
  if (params.max !== undefined) next.maxPrice = String(params.max)
  if (params.min === undefined && params.max === undefined && params.range) {
    const [min, max] = params.range.split('-').map(Number)
    if (Number.isFinite(min) && Number.isFinite(max)) {
      next.minPrice = String(min)
      next.maxPrice = String(max)
    }
  }
  next.cpuFamilies = knownValues(params.cpu, known?.cpuFamilies)
  next.rams = knownValues(params.ram, known?.rams)
  next.ssds = knownValues(params.ssd, known?.ssds)
  next.brands = knownValues(params.brand, known?.brands)
  next.onlyDiscount = Boolean(params.pvpr)
  next.onlyMin = Boolean(params.minhist)
  next.onlyRecentDrop = Boolean(params.drop)
  next.onlyFavorites = Boolean(params.fav)
  next.showDiscontinued = Boolean(params.disc)
  return next
}

/** Construye la query de la URL omitiendo los valores por defecto. */
export function catalogParamsFromFilters(
  filters: Filters,
  sort: SortKey,
  defaultSortKey: SortKey
): CatalogParams {
  const params: CatalogParams = {}
  const search = filters.search.trim()
  if (search) params.q = search
  const min = integerPrice(filters.minPrice)
  const max = integerPrice(filters.maxPrice)
  if (min !== undefined) params.min = min
  if (max !== undefined) params.max = max
  if (filters.cpuFamilies.length) params.cpu = [...filters.cpuFamilies]
  if (filters.rams.length) params.ram = [...filters.rams]
  if (filters.ssds.length) params.ssd = [...filters.ssds]
  if (filters.brands.length) params.brand = [...filters.brands]
  if (filters.onlyDiscount) params.pvpr = true
  if (filters.onlyMin) params.minhist = true
  if (filters.onlyRecentDrop) params.drop = true
  if (filters.onlyFavorites) params.fav = true
  if (filters.showDiscontinued) params.disc = true
  if (sort !== defaultSortKey) params.sort = sortToParam(sort)
  return params
}

export interface Stats {
  total: number
  medianPrice: number | null
  minPrice: number | null
  maxPrice: number | null
  withDiscount: number
  discountShare: number
  days: number
  updated: string | null
  prevScrape: Scrape | null
  medianDeltaPct: number | null
  matchedMedianChange: number | null
  withPrice: number
}

export function datasetStats(dataset: Dataset): Stats {
  const active = activeProducts(dataset.products)
  const withPrice = active.filter((product) => product.currentPrice !== null)
  const prices = withPrice.map((product) => product.currentPrice as number)
  const medianPrice = median(prices)
  const scraper = dataset.meta.scrapes
  const prevScrape = scraper.length >= 2 ? scraper[scraper.length - 2] : null
  const currentScrape = scraper.length >= 1 ? scraper[scraper.length - 1] : null
  const medianDeltaPct =
    medianPrice !== null && prevScrape?.median != null && prevScrape.median > 0
      ? ((medianPrice - prevScrape.median) / prevScrape.median) * 100
      : null
  const matchedMedianChange = currentScrape?.matchedMedianChange ?? null
  const withDiscount = active.filter((product) => (product.discountPvpr ?? 0) > 0).length
  return {
    total: active.length,
    medianPrice,
    minPrice: prices.length ? Math.min(...prices) : null,
    maxPrice: prices.length ? Math.max(...prices) : null,
    withDiscount,
    discountShare: active.length ? (withDiscount / active.length) * 100 : 0,
    days: scraper.length,
    updated: dataset.meta.lastScrape
      ? `${dataset.meta.lastScrape} ${dataset.meta.lastScrapeTime || ''}`.trim()
      : latestUpdated(dataset.products),
    prevScrape,
    medianDeltaPct,
    matchedMedianChange,
    withPrice: withPrice.length,
  }
}

function latestUpdated(products: Product[]): string | null {
  let latest: string | null = null
  for (const product of products) {
    if (product.lastUpdated && (!latest || product.lastUpdated > latest)) latest = product.lastUpdated
  }
  return latest
}

export interface Movement {
  product: Product
  abs: number
  pct: number
}

export function movements(products: Product[], direction: 'down' | 'up', limit = 8): Movement[] {
  const list = products
    .filter(
      (product) =>
        !product.isDiscontinued &&
        product.deltaHabitualPct !== null &&
        product.deltaHabitual !== null &&
        isSignificantMovement(product.deltaHabitual, product.deltaHabitualPct) &&
        (direction === 'down' ? product.deltaHabitualPct < 0 : product.deltaHabitualPct > 0)
    )
    .map((product) => ({
      product,
      abs: product.deltaHabitual ?? 0,
      pct: product.deltaHabitualPct as number,
    }))
  list.sort((a, b) => (direction === 'down' ? a.pct - b.pct : b.pct - a.pct))
  return list.slice(0, limit)
}

export interface RangeBucket {
  from: number
  to: number
  count: number
  isMedian: boolean
}

export function priceRanges(products: Product[], step = 250): RangeBucket[] {
  const active = products.filter((product) => !product.isDiscontinued && product.currentPrice !== null)
  const prices = active.map((product) => product.currentPrice as number)
  if (!prices.length) return []
  const medianPrice = median(prices)
  const start = Math.floor(Math.min(...prices) / step) * step
  const end = Math.ceil(Math.max(...prices) / step) * step
  const buckets: RangeBucket[] = []
  for (let from = start; from < end; from += step) {
    const to = from + step
    const count = prices.filter((price) => price >= from && (from + step === end ? price <= to : price < to)).length
    buckets.push({ from, to, count, isMedian: false })
  }
  while (buckets.length && buckets[0].count === 0) buckets.shift()
  while (buckets.length && buckets[buckets.length - 1].count === 0) buckets.pop()
  if (medianPrice !== null) {
    for (const bucket of buckets) {
      if (medianPrice >= bucket.from && medianPrice < bucket.to) {
        bucket.isMedian = true
        break
      }
    }
  }
  return buckets
}

export function priceBounds(products: Product[]): { min: number; max: number } {
  const prices = products
    .filter((product) => !product.isDiscontinued && product.currentPrice !== null)
    .map((product) => product.currentPrice as number)
  if (!prices.length) return { min: 0, max: 1000 }
  return {
    min: Math.floor(Math.min(...prices) / 250) * 250,
    max: Math.ceil(Math.max(...prices) / 250) * 250,
  }
}

/**
 * "PCs que bajan" por scrape, contando solo movimientos significativos
 * (|Δ| ≥ 1 € y |Δ%| ≥ 0,05 %). Se calcula desde el histórico real.
 */
export function significantDropBars(
  history: HistoryMap,
  scrapes: Scrape[]
): { date: string; value: number }[] {
  const counts = new Map<string, number>()
  for (const series of Object.values(history)) {
    if (!Array.isArray(series) || series.length < 2) continue
    const sorted = [...series]
      .filter((entry) => Number.isFinite(Number(entry[1])))
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    let previous: number | null = null
    for (const entry of sorted) {
      const date = String(entry[0]).slice(0, 10)
      const price = Number(entry[1])
      if (!Number.isFinite(price)) continue
      if (previous !== null && previous > 0) {
        const diff = price - previous
        const pct = (diff / previous) * 100
        if (diff <= -SIGNIFICANT_ABS && Math.abs(pct) >= SIGNIFICANT_PCT) {
          counts.set(date, (counts.get(date) || 0) + 1)
        }
      }
      previous = price
    }
  }
  return scrapes.map((scrape) => ({ date: scrape.date, value: counts.get(scrape.date) || 0 }))
}

export function priceHistogram(
  products: Product[],
  bins: number,
  min: number,
  max: number
): number[] {
  const counts = new Array(bins).fill(0)
  if (max <= min) return counts
  for (const product of products) {
    if (product.isDiscontinued || product.currentPrice === null) continue
    const ratio = (product.currentPrice - min) / (max - min)
    const index = Math.min(bins - 1, Math.max(0, Math.floor(ratio * bins)))
    counts[index] += 1
  }
  return counts
}

/* ------------------------------------------------------------------ */
/* Favoritos                                                           */
/* ------------------------------------------------------------------ */

const FAVORITES_KEY = 'pccom:favorites'
const FAVORITES_META_KEY = 'pccom:favorites:meta'

export interface FavoriteSaved {
  /** Fecha local en formato ISO (YYYY-MM-DD). */
  date: string
  /** Precio en el momento de guardar. */
  price: number
}

export function loadFavorites(): Set<string> {
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY)
    if (!raw) return new Set()
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((value): value is string => typeof value === 'string'))
  } catch {
    return new Set()
  }
}

export function saveFavorites(favorites: Set<string>): void {
  try {
    window.localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favorites]))
  } catch {
    /* localStorage puede estar bloqueado; los favoritos siguen en memoria */
  }
}

export function loadFavoriteMeta(): Record<string, FavoriteSaved> {
  try {
    const raw = window.localStorage.getItem(FAVORITES_META_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: Record<string, FavoriteSaved> = {}
    for (const [sku, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue
      const candidate = value as { date?: unknown; price?: unknown }
      if (typeof candidate.date !== 'string' || typeof candidate.price !== 'number') continue
      if (!Number.isFinite(candidate.price)) continue
      result[sku] = { date: candidate.date, price: candidate.price }
    }
    return result
  } catch {
    return {}
  }
}

export function saveFavoriteMeta(meta: Record<string, FavoriteSaved>): void {
  try {
    window.localStorage.setItem(FAVORITES_META_KEY, JSON.stringify(meta))
  } catch {
    /* localStorage puede estar bloqueado; los metadatos siguen en memoria */
  }
}

export function validDate(iso: string | null): boolean {
  return Boolean(parseISO(iso))
}
