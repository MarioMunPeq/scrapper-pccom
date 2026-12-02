#!/usr/bin/env node
/**
 * Genera web/public/data/analysis.json a partir de data/history.csv.
 *
 * Solo utiliza datos reales del histórico: no inventa precios ni rellena días
 * sin scrape. DATA_DIR permite apuntar a una carpeta temporal en las pruebas y
 * OUT_DIR permite escribir el JSON fuera de web/public/data.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..')
const EVENTS_FILE = path.join(SCRIPT_DIR, '..', 'src', 'lib', 'events.json')
const EVENTS = JSON.parse(fs.readFileSync(EVENTS_FILE, 'utf-8'))

export const BLACK_FRIDAY = EVENTS.blackFriday
export const CYBER_MONDAY = EVENTS.cyberMonday

const DEFAULT_DATA_DIR = path.join(REPO_ROOT, 'data')
const DEFAULT_OUT_DIR = path.join(SCRIPT_DIR, '..', 'public', 'data')

const RTX_5070_RE = /rtx\s*-?\s*5070(?!\s*-?\s*ti\b)/i

const BRAND_RULES = [
  [/neo\s*-?\s*pc/i, 'NeoPC'],
  [/\bpc\s*com\b/i, 'PcCom'],
  [/\bpc\s*(?:gaming\s*)?racing\b/i, 'PC Racing'],
  [/\bepical\b/i, 'Epical-Q'],
  [/\bi?buypower\b/i, 'IBUYPOWER'],
  [/\bvibox\b/i, 'Vibox'],
  [/\bvist\b/i, 'Vist'],
  [/\btecnowake\b/i, 'Tecnowake'],
  [/\bnitro\s*-?\s*pc\b/i, 'Nitropc'],
  [/\bpcm\b/i, 'PCM'],
  [/\bpcgam\b/i, 'PCGAM'],
  [/\bdeep\s*gaming\b/i, 'DeepGaming'],
  [/\bmegaman[ií]a\b/i, 'Megamania'],
  [/\bgreed\b/i, 'GREED'],
  [/\bbeastcom\b/i, 'BEASTCOM'],
  [/\bzone\s*evil\b/i, 'Zone Evil'],
  [/\bhur[aá]can\b/i, 'Huracan'],
  [/\bmsi\b/i, 'MSI'],
  [/\basus\b/i, 'ASUS'],
  [/\blenovo\b/i, 'Lenovo'],
  [/\bacer\b/i, 'Acer'],
  [/\bcooler\s*master\b/i, 'Cooler Master'],
  [/\baeon\b/i, 'Aeon'],
  [/\bcentrum\b/i, 'Centrum'],
  [/\bdaitona\b/i, 'Daitona'],
  [/\bracing\b/i, 'PC Racing'],
]

const NAME_PREFIXES = [
  /^PC\s+Sobremesa\s+/i,
  /^PC\s+de\s+Sobremesa\s+/i,
  /^Ordenador\s+Sobremesa\s+/i,
  /^Sobremesa\s+/i,
]

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function parsePrice(value) {
  if (value === null || value === undefined || value === '') return null
  let text = String(value).replace(/\u00a0/g, ' ').trim()
  if (!text) return null
  if (text.includes('?')) text = text.replace('?', '').trim()

  let processed = text
  if (processed.includes(',')) {
    processed = processed.replace(/\./g, '').replace(',', '.')
  } else if (/^\d+\.\d{2}$/.test(processed)) {
    processed = processed
  } else if (/^\d+\.\d{3}$/.test(processed)) {
    processed = processed.replace(/\./g, '')
  }

  const num = Number.parseFloat(processed)
  return Number.isFinite(num) ? num : null
}

function round(value, decimals = 2) {
  if (!Number.isFinite(value)) return null
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

function median(values) {
  const cleanValues = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b)
  if (!cleanValues.length) return null
  const mid = Math.floor(cleanValues.length / 2)
  return cleanValues.length % 2
    ? cleanValues[mid]
    : (cleanValues[mid - 1] + cleanValues[mid]) / 2
}

function parseCSV(content) {
  const text = content.replace(/^\uFEFF/, '')
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }

    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\r') {
      // ignorar CR
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  if (!rows.length) return []
  const headers = rows[0].map((header) => header.trim())
  const out = []
  for (let index = 1; index < rows.length; index++) {
    const values = rows[index]
    if (values.every((value) => String(value).trim() === '')) continue
    const entry = {}
    for (let column = 0; column < headers.length; column++) {
      entry[headers[column]] = column < values.length ? values[column] : ''
    }
    out.push(entry)
  }
  return out
}

function extractBrand(name) {
  for (const [re, brand] of BRAND_RULES) {
    if (re.test(name)) return brand
  }
  return ''
}

function shortNameOf(name) {
  let out = clean(name)
  let changed = true
  while (changed) {
    changed = false
    for (const re of NAME_PREFIXES) {
      if (re.test(out)) {
        out = clean(out.replace(re, ''))
        changed = true
      }
    }
  }
  return out || clean(name)
}

function dayNumber(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return NaN
  return Date.UTC(y, m - 1, d) / 86_400_000
}

function isoFromDay(day) {
  return new Date(Math.round(day) * 86_400_000).toISOString().slice(0, 10)
}

function missingDatesBetween(start, end, present) {
  const missing = []
  const from = dayNumber(start)
  const to = dayNumber(end)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return missing
  for (let day = from; day <= to; day++) {
    const iso = isoFromDay(day)
    if (!present.has(iso)) missing.push(iso)
  }
  return missing
}

function emptyAnalysis(reason) {
  return {
    generatedAt: new Date().toISOString(),
    baseline: null,
    campaign: { start: BLACK_FRIDAY, end: CYBER_MONDAY },
    scrapes: [],
    missingDates: [],
    skus: [],
    summary: {
      verdict: { label: 'Datos insuficientes', index: null, basket: 0, reason },
      bfDate: BLACK_FRIDAY,
      cmDate: CYBER_MONDAY,
      lastDate: null,
      indexBf: null,
      indexCm: null,
      indexLast: null,
      patterns: {
        'rebaja-real': { count: 0, pct: 0 },
        'subio-y-bajo': { count: 0, pct: 0 },
        subio: { count: 0, pct: 0 },
        'sin-movimiento': { count: 0, pct: 0 },
      },
      patternTotal: 0,
      topReductions: [],
      topRises: [],
      subioYBajo: [],
      brands: [],
      pvprChanged: 0,
      pvprComparable: 0,
      pvprBase: null,
      pvprBf: null,
      pvprLast: null,
    },
  }
}

/**
 * Calcula el análisis completo. No escribe nada.
 * @param {{ dataDir?: string, productsFallback?: string }} options
 */
export function buildAnalysis(options = {}) {
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : DEFAULT_DATA_DIR
  const historyFile = path.join(dataDir, 'history.csv')
  const productsFile = path.join(dataDir, 'products.json')
  const productsFallback = options.productsFallback
    ? path.resolve(options.productsFallback)
    : path.join(DEFAULT_DATA_DIR, 'products.json')

  if (!fs.existsSync(historyFile)) {
    return emptyAnalysis('No hay histórico de precios disponible.')
  }

  const rows = parseCSV(fs.readFileSync(historyFile, 'utf-8')).filter(
    (row) => row.fecha && row.sku && parsePrice(row.precio) !== null
  )
  if (!rows.length) return emptyAnalysis('El histórico no contiene precios.')

  let products = {}
  const metadataFile = fs.existsSync(productsFile) ? productsFile : productsFallback
  try {
    products = JSON.parse(fs.readFileSync(metadataFile, 'utf-8'))
  } catch {
    products = {}
  }

  const metadata = {}
  for (const [sku, item] of Object.entries(products)) {
    if (item && item.name) metadata[String(sku)] = { name: clean(item.name), url: String(item.url || '') }
  }

  const universe = rows.filter(
    (row) => metadata[String(row.sku)] && RTX_5070_RE.test(metadata[String(row.sku)].name)
  )
  if (!universe.length) return emptyAnalysis('No hay PCs RTX 5070 con metadatos en el histórico.')

  const allDates = [...new Set(rows.map((row) => row.fecha))].sort()
  const baseline = allDates[0]
  const lastDate = allDates[allDates.length - 1]
  const dateSet = new Set(allDates)

  // Última fila de cada SKU y día (si hubiera más de un scrape el mismo día).
  const bySku = new Map()
  for (const row of universe) {
    const sku = String(row.sku)
    if (!bySku.has(sku)) bySku.set(sku, new Map())
    bySku.get(sku).set(row.fecha, {
      date: row.fecha,
      price: parsePrice(row.precio),
      pvpr: parsePrice(row.precio_anterior),
    })
  }

  const byDate = new Map()
  for (const [sku, entries] of bySku) {
    for (const entry of entries.values()) {
      if (!byDate.has(entry.date)) byDate.set(entry.date, new Map())
      byDate.get(entry.date).set(sku, entry)
    }
  }

  const baselineRoster = new Set()
  const basePriceBySku = new Map()
  for (const [sku, entries] of bySku) {
    const entry = entries.get(baseline)
    if (entry && entry.price !== null) {
      baselineRoster.add(sku)
      basePriceBySku.set(sku, entry.price)
    }
  }

  const scrapes = []
  for (const date of allDates) {
    const entries = byDate.get(date) || new Map()
    const ratios = []
    let cheaper = 0
    let equal = 0
    let expensive = 0

    for (const sku of baselineRoster) {
      const entry = entries.get(sku)
      if (!entry || entry.price === null) continue
      const basePrice = basePriceBySku.get(sku)
      if (!basePrice) continue
      const ratio = entry.price / basePrice
      ratios.push(ratio)
      if (ratio < 0.995) cheaper += 1
      else if (Math.abs(ratio - 1) <= 0.005) equal += 1
      else if (ratio > 1.005) expensive += 1
    }

    const pvprDiscounts = []
    let skusConPvpr = 0
    for (const entry of entries.values()) {
      if (entry.price === null || entry.pvpr === null) continue
      if (entry.pvpr > entry.price) {
        skusConPvpr += 1
        pvprDiscounts.push((1 - entry.price / entry.pvpr) * 100)
      }
    }

    const basket = ratios.length
    const index = basket ? 100 * median(ratios) : null
    scrapes.push({
      date,
      basket,
      index: index === null ? null : round(index, 2),
      cheaperPct: basket ? round((cheaper / basket) * 100, 2) : 0,
      equalPct: basket ? round((equal / basket) * 100, 2) : 0,
      expensivePct: basket ? round((expensive / basket) * 100, 2) : 0,
      cheaperCount: cheaper,
      equalCount: equal,
      expensiveCount: expensive,
      pvprMedianoBajo: pvprDiscounts.length ? round(median(pvprDiscounts), 2) : null,
      skusConPvpr,
    })
  }

  const skus = []
  for (const [sku, entries] of bySku) {
    const baseEntry = entries.get(baseline)
    if (!baseEntry || baseEntry.price === null) continue
    if (entries.size < 2) continue

    const meta = metadata[sku]
    const basePrice = baseEntry.price
    const series = [...entries.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
    const prices = series.filter((entry) => entry.price !== null).map((entry) => entry.price)
    const minPrice = Math.min(...prices)
    const maxPrice = Math.max(...prices)

    const preEntries = series.filter((entry) => entry.date < BLACK_FRIDAY && entry.price !== null)
    const campaignEntries = series.filter(
      (entry) => entry.date >= BLACK_FRIDAY && entry.date <= CYBER_MONDAY && entry.price !== null
    )
    const minPrePrice = preEntries.length
      ? Math.min(...preEntries.map((entry) => entry.price))
      : null
    const lastPrePrice = preEntries.length
      ? preEntries[preEntries.length - 1].price
      : null
    const campaignMinPrice = campaignEntries.length
      ? Math.min(...campaignEntries.map((entry) => entry.price))
      : null

    const threshold = minPrePrice !== null ? Math.max(1, minPrePrice * 0.005) : null
    const rebajaReal =
      campaignMinPrice !== null &&
      minPrePrice !== null &&
      threshold !== null &&
      campaignMinPrice <= minPrePrice - threshold

    const subidaPrevia =
      preEntries.length >= 2 &&
      lastPrePrice !== null &&
      lastPrePrice >= basePrice * 1.005

    const subioYBajo =
      subidaPrevia &&
      campaignMinPrice !== null &&
      lastPrePrice !== null &&
      campaignMinPrice <= lastPrePrice - Math.max(1, lastPrePrice * 0.005)

    const pattern = subioYBajo
      ? 'subio-y-bajo'
      : rebajaReal
        ? 'rebaja-real'
        : subidaPrevia
          ? 'subio'
          : 'sin-movimiento'

    const priceAt = (date) => {
      const entry = entries.get(date)
      return entry && entry.price !== null ? entry.price : null
    }
    const changeAt = (date) => {
      const price = priceAt(date)
      return price === null ? null : round(((price - basePrice) / basePrice) * 100, 2)
    }

    const bfPrice = priceAt(BLACK_FRIDAY)
    const cmPrice = priceAt(CYBER_MONDAY)
    const lastPrice = priceAt(lastDate)
    const reductionPct =
      minPrePrice !== null && campaignMinPrice !== null && minPrePrice > 0
        ? round(((minPrePrice - campaignMinPrice) / minPrePrice) * 100, 2)
        : null

    skus.push({
      sku,
      name: meta.name,
      shortName: shortNameOf(meta.name),
      brand: extractBrand(meta.name) || 'Sin marca',
      url: meta.url,
      basePrice: round(basePrice, 2),
      minPrice: round(minPrice, 2),
      maxPrice: round(maxPrice, 2),
      lastPrice: lastPrice === null ? null : round(lastPrice, 2),
      bfPrice: bfPrice === null ? null : round(bfPrice, 2),
      cmPrice: cmPrice === null ? null : round(cmPrice, 2),
      lastPrePrice: lastPrePrice === null ? null : round(lastPrePrice, 2),
      minPrePrice: minPrePrice === null ? null : round(minPrePrice, 2),
      campaignMinPrice: campaignMinPrice === null ? null : round(campaignMinPrice, 2),
      changeBfPct: changeAt(BLACK_FRIDAY),
      changeCmPct: changeAt(CYBER_MONDAY),
      changeLastPct: changeAt(lastDate),
      rebajaReal,
      subidaPrevia,
      pattern,
      reductionPct,
      pvprBase: baseEntry.pvpr,
      pvprLast: (() => {
        const entry = entries.get(lastDate)
        return entry ? entry.pvpr : null
      })(),
    })
  }

  const scrapeByDate = new Map(scrapes.map((scrape) => [scrape.date, scrape]))
  const bfScrape = scrapeByDate.get(BLACK_FRIDAY) || null
  const cmScrape = scrapeByDate.get(CYBER_MONDAY) || null
  const lastScrape = scrapeByDate.get(lastDate) || null

  let verdict
  if (!bfScrape) {
    verdict = {
      label: 'Datos insuficientes',
      index: null,
      basket: 0,
      reason: `No hay scrape del ${BLACK_FRIDAY}.`,
    }
  } else if (bfScrape.basket < 50 || bfScrape.index === null) {
    verdict = {
      label: 'Datos insuficientes',
      index: bfScrape.index,
      basket: bfScrape.basket,
      reason: `Solo hay ${bfScrape.basket} PCs comparables en Black Friday; se necesitan al menos 50.`,
    }
  } else if (bfScrape.index <= 97) {
    verdict = { label: 'Bajada generalizada', index: bfScrape.index, basket: bfScrape.basket, reason: '' }
  } else if (bfScrape.index <= 99.5) {
    verdict = { label: 'Bajada moderada', index: bfScrape.index, basket: bfScrape.basket, reason: '' }
  } else if (bfScrape.index < 100.5) {
    verdict = { label: 'Sin cambios apreciables', index: bfScrape.index, basket: bfScrape.basket, reason: '' }
  } else {
    verdict = { label: 'Los precios subieron', index: bfScrape.index, basket: bfScrape.basket, reason: '' }
  }

  const patternCounts = {
    'rebaja-real': 0,
    'subio-y-bajo': 0,
    subio: 0,
    'sin-movimiento': 0,
  }
  for (const sku of skus) patternCounts[sku.pattern] += 1
  const patternTotal = skus.length
  const patterns = Object.fromEntries(
    Object.entries(patternCounts).map(([key, count]) => [
      key,
      { count, pct: patternTotal ? round((count / patternTotal) * 100, 2) : 0 },
    ])
  )

  const movementOf = (sku, price, extra = {}) => {
    if (price === null) return null
    const changePct = round(((price - sku.basePrice) / sku.basePrice) * 100, 2)
    return {
      sku: sku.sku,
      name: sku.name,
      shortName: sku.shortName,
      brand: sku.brand,
      basePrice: sku.basePrice,
      price: round(price, 2),
      deltaAbs: round(price - sku.basePrice, 2),
      changePct,
      ...extra,
    }
  }

  const topReductions = skus
    .filter((sku) => sku.rebajaReal && sku.campaignMinPrice !== null && sku.reductionPct !== null)
    .sort((a, b) => b.reductionPct - a.reductionPct)
    .slice(0, 10)
    .map((sku) => movementOf(sku, sku.campaignMinPrice, { reductionPct: sku.reductionPct }))
    .filter(Boolean)

  const topRises = skus
    .filter((sku) => sku.lastPrice !== null && sku.changeLastPct !== null && sku.changeLastPct > 0)
    .sort((a, b) => b.changeLastPct - a.changeLastPct)
    .slice(0, 10)
    .map((sku) => movementOf(sku, sku.lastPrice))
    .filter(Boolean)

  const subioYBajo = skus
    .filter((sku) => sku.pattern === 'subio-y-bajo' && sku.campaignMinPrice !== null)
    .sort((a, b) => (a.changeLastPct ?? 0) - (b.changeLastPct ?? 0))
    .slice(0, 10)
    .map((sku) => movementOf(sku, sku.campaignMinPrice))
    .filter(Boolean)

  const brandMap = new Map()
  for (const sku of skus) {
    if (sku.lastPrice === null || sku.changeLastPct === null) continue
    if (!brandMap.has(sku.brand)) brandMap.set(sku.brand, { brand: sku.brand, changes: [] })
    brandMap.get(sku.brand).changes.push(sku.changeLastPct)
  }
  const brands = [...brandMap.values()]
    .filter((group) => group.changes.length >= 5)
    .map((group) => ({
      brand: group.brand,
      n: group.changes.length,
      medianChangePct: round(median(group.changes), 2),
      fallingPct: round(
        (group.changes.filter((change) => change < -0.5).length / group.changes.length) * 100,
        2
      ),
    }))
    .sort((a, b) => b.n - a.n)

  let pvprChanged = 0
  let pvprComparable = 0
  for (const sku of skus) {
    if (sku.pvprBase === null || sku.pvprLast === null) continue
    pvprComparable += 1
    if (Math.abs(sku.pvprLast - sku.pvprBase) >= 1) pvprChanged += 1
  }

  return {
    generatedAt: new Date().toISOString(),
    baseline,
    campaign: { start: BLACK_FRIDAY, end: CYBER_MONDAY },
    scrapes,
    missingDates: missingDatesBetween(baseline, lastDate, dateSet),
    skus,
    summary: {
      verdict,
      bfDate: BLACK_FRIDAY,
      cmDate: CYBER_MONDAY,
      lastDate,
      indexBf: bfScrape ? bfScrape.index : null,
      indexCm: cmScrape ? cmScrape.index : null,
      indexLast: lastScrape ? lastScrape.index : null,
      patterns,
      patternTotal,
      topReductions,
      topRises,
      subioYBajo,
      brands,
      pvprChanged,
      pvprComparable,
      pvprBase: scrapes.find((scrape) => scrape.date === baseline)?.pvprMedianoBajo ?? null,
      pvprBf: bfScrape ? bfScrape.pvprMedianoBajo : null,
      pvprLast: lastScrape ? lastScrape.pvprMedianoBajo : null,
    },
  }
}

/** Escribe analysis.json en outDir. Devuelve el objeto calculado. */
export function writeAnalysis(options = {}) {
  const outDir = options.outDir ? path.resolve(options.outDir) : DEFAULT_OUT_DIR
  const analysis = buildAnalysis(options)
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'analysis.json'), JSON.stringify(analysis, null, 2))
  return analysis
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isCli) {
  const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : DEFAULT_DATA_DIR
  const outDir = process.env.OUT_DIR ? path.resolve(process.env.OUT_DIR) : DEFAULT_OUT_DIR
  console.log(`DATA_DIR: ${dataDir}`)
  console.log(`OUT_DIR:  ${outDir}`)
  const analysis = writeAnalysis({ dataDir, outDir })
  console.log(
    `analysis.json · base ${analysis.baseline ?? '—'} · ${analysis.skus.length} SKUs · ${
      analysis.summary.verdict.label
    }`
  )
}
