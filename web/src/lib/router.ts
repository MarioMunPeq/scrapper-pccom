export type View = 'home' | 'catalog' | 'product' | 'favorites' | 'black-friday' | 'compare'

export interface CatalogParams {
  q?: string
  min?: number
  max?: number
  cpu?: string[]
  ram?: string[]
  ssd?: string[]
  brand?: string[]
  pvpr?: boolean
  minhist?: boolean
  drop?: boolean
  fav?: boolean
  disc?: boolean
  sort?: string
  /** Compatibilidad con enlaces antiguos del resumen. */
  range?: string
}

export interface Route {
  view: View
  sku: string | null
  catalog: CatalogParams | null
  compareSkus: string[] | null
  hash: string
}

/** Valores de `sort` admitidos en la URL. */
export const SORT_PARAM_VALUES = [
  'drop',
  'rise',
  'price-asc',
  'price-desc',
  'pvpr',
  'near-min',
  'name',
  // Nombres internos antiguos.
  'recent-drop',
  'recent-rise',
  'pvpr-discount',
] as const

function parseQuery(raw: string): URLSearchParams {
  return new URLSearchParams(raw.startsWith('?') ? raw.slice(1) : raw)
}

function integerParam(query: URLSearchParams, key: string): number | undefined {
  if (!query.has(key)) return undefined
  const raw = (query.get(key) || '').trim()
  if (!/^\d+$/.test(raw)) return undefined
  const value = Number(raw)
  return Number.isSafeInteger(value) ? value : undefined
}

function listParam(query: URLSearchParams, key: string): string[] | undefined {
  if (!query.has(key)) return undefined
  const values = (query.get(key) || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  if (!values.length) return undefined
  return [...new Set(values)]
}

function flagParam(query: URLSearchParams, key: string): boolean | undefined {
  const raw = (query.get(key) || '').trim().toLowerCase()
  return raw === '1' || raw === 'true' ? true : undefined
}

function catalogParams(query: URLSearchParams): CatalogParams {
  const params: CatalogParams = {}
  const q = (query.get('q') || '').trim()
  if (q) params.q = q

  const min = integerParam(query, 'min')
  const max = integerParam(query, 'max')
  if (min !== undefined) params.min = min
  if (max !== undefined) params.max = max

  const cpu = listParam(query, 'cpu')
  const ram = listParam(query, 'ram')
  const ssd = listParam(query, 'ssd')
  const brand = listParam(query, 'brand')
  if (cpu) params.cpu = cpu
  if (ram) params.ram = ram
  if (ssd) params.ssd = ssd
  if (brand) params.brand = brand

  const pvpr = flagParam(query, 'pvpr')
  const minhist = flagParam(query, 'minhist')
  const drop = flagParam(query, 'drop')
  const fav = flagParam(query, 'fav')
  const disc = flagParam(query, 'disc')
  if (pvpr) params.pvpr = true
  if (minhist) params.minhist = true
  if (drop) params.drop = true
  if (fav) params.fav = true
  if (disc) params.disc = true

  const sort = query.get('sort')
  if (sort && (SORT_PARAM_VALUES as readonly string[]).includes(sort)) params.sort = sort

  const range = query.get('range')
  if (range && /^\d+-\d+$/.test(range)) params.range = range
  return params
}

/** Rutas hash existentes + #/catalogo y #/favoritos. */
export function parseRoute(hash: string): Route {
  const clean = (hash || '').replace(/^#/, '')
  const [pathPart, queryPart = ''] = clean.split('?')
  const query = parseQuery(queryPart)

  if (pathPart === '/product' || pathPart.startsWith('/product/')) {
    let sku: string | null = null
    if (pathPart.startsWith('/product/')) {
      sku = decodeURIComponent(pathPart.slice('/product/'.length)) || null
    } else {
      sku = query.get('sku')
    }
    return { view: 'product', sku, catalog: null, compareSkus: null, hash }
  }

  if (pathPart === '/catalogo' || pathPart === '/listado' || pathPart.startsWith('/catalogo/')) {
    return { view: 'catalog', sku: null, catalog: catalogParams(query), compareSkus: null, hash }
  }

  if (pathPart === '/favoritos' || pathPart.startsWith('/favoritos')) {
    return { view: 'favorites', sku: null, catalog: null, compareSkus: null, hash }
  }

  if (pathPart === '/black-friday' || pathPart.startsWith('/black-friday')) {
    return { view: 'black-friday', sku: null, catalog: null, compareSkus: null, hash }
  }

  if (pathPart === '/comparar' || pathPart.startsWith('/comparar')) {
    return {
      view: 'compare',
      sku: null,
      catalog: null,
      compareSkus: listParam(query, 'skus') ?? null,
      hash,
    }
  }

  return { view: 'home', sku: null, catalog: null, compareSkus: null, hash }
}

export function productHref(sku: string): string {
  return `#/product/${encodeURIComponent(sku)}`
}

export const HREFS = {
  home: '#/',
  catalog: '#/catalogo',
  favorites: '#/favoritos',
  blackFriday: '#/black-friday',
  compare: '#/comparar',
}

export function compareHref(skus: string[]): string {
  const unique = [...new Set(skus.filter(Boolean))].slice(0, 4)
  if (!unique.length) return HREFS.compare
  const query = new URLSearchParams()
  query.set('skus', unique.join(','))
  return `${HREFS.compare}?${query.toString()}`
}

export function catalogHref(params?: CatalogParams): string {
  if (!params) return HREFS.catalog
  const query = new URLSearchParams()
  if (params.q) query.set('q', params.q)
  if (params.min !== undefined) query.set('min', String(params.min))
  if (params.max !== undefined) query.set('max', String(params.max))
  if (params.cpu?.length) query.set('cpu', params.cpu.join(','))
  if (params.ram?.length) query.set('ram', params.ram.join(','))
  if (params.ssd?.length) query.set('ssd', params.ssd.join(','))
  if (params.brand?.length) query.set('brand', params.brand.join(','))
  if (params.pvpr) query.set('pvpr', '1')
  if (params.minhist) query.set('minhist', '1')
  if (params.drop) query.set('drop', '1')
  if (params.fav) query.set('fav', '1')
  if (params.disc) query.set('disc', '1')
  if (params.sort) query.set('sort', params.sort)
  if (params.range) query.set('range', params.range)
  const text = query.toString()
  return text ? `${HREFS.catalog}?${text}` : HREFS.catalog
}

export function navActive(
  view: View
): 'home' | 'catalog' | 'favorites' | 'black-friday' | null {
  if (view === 'home') return 'home'
  if (view === 'catalog' || view === 'product') return 'catalog'
  if (view === 'favorites') return 'favorites'
  if (view === 'black-friday') return 'black-friday'
  return null
}
