#!/usr/bin/env node
/**
 * Valida los datos de origen antes de publicar la web.
 *
 * Lee data/history.csv, data/products.json y data/scrapes.csv (o los que haya
 * en DATA_DIR) y escribe {status, checkedAt, scrapes, errors, warnings} en
 * public/data/validation.json (o en OUT_DIR). Sale con código 1 si hay ✗.
 *
 * Sin dependencias externas.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..')
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(REPO_ROOT, 'data')
const OUT_DIR = process.env.OUT_DIR
  ? path.resolve(process.env.OUT_DIR)
  : path.join(SCRIPT_DIR, '..', 'public', 'data')

const HISTORY_FILE = path.join(DATA_DIR, 'history.csv')
const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json')
const SCRAPES_FILE = path.join(DATA_DIR, 'scrapes.csv')
const IGNORE_FILE = path.join(DATA_DIR, 'validation-ignore.json')
const OUTPUT_FILE = path.join(OUT_DIR, 'validation.json')

const EXPECTED_HEADER = [
  'fecha',
  'hora',
  'sku',
  'precio',
  'precio_anterior',
  'descuento',
  'disponibilidad',
]
const RTX_5070_RE = /rtx\s*-?\s*5070(?!\s*-?\s*ti\b)/i
const MIN_PRICE = 500
const MAX_PRICE = 15000
const STALE_DAYS = 3
const MISSING_METADATA_LIMIT = 0.03
const DROP_ERROR_LIMIT = 0.25
const DROP_WARN_LIMIT = 0.07
const PRICE_CHANGE_WARN = 0.6

const checks = []
const errors = []
const warnings = []

function check(status, name, detail = '') {
  checks.push({ status, name, detail })
  if (status === 'error') errors.push(`${name}${detail ? ` · ${detail}` : ''}`)
  if (status === 'warn') warnings.push(`${name}${detail ? ` · ${detail}` : ''}`)
}

function ok(name, detail = '') {
  check('ok', name, detail)
}

function fail(name, detail = '') {
  check('error', name, detail)
}

function warn(name, detail = '') {
  check('warn', name, detail)
}

function parseCSV(content) {
  const text = String(content).replace(/^\uFEFF/, '')
  const rows = []
  let row = []
  let field = ''
  let quoted = false

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          quoted = false
        }
      } else {
        field += char
      }
      continue
    }
    if (char === '"') {
      quoted = true
    } else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\r') {
      // El salto real lo marca \n.
    } else if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += char
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

function readCSV(file) {
  const rows = parseCSV(fs.readFileSync(file, 'utf8'))
  if (!rows.length) return { headers: [], records: [] }
  const headers = rows[0].map((value) => String(value).trim())
  const records = []
  for (let index = 1; index < rows.length; index += 1) {
    const values = rows[index]
    if (values.every((value) => String(value).trim() === '')) continue
    const record = {}
    for (let column = 0; column < headers.length; column += 1) {
      record[headers[column]] = column < values.length ? values[column] : ''
    }
    records.push(record)
  }
  return { headers, records }
}

function validISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function parsePrice(value) {
  const text = String(value ?? '').trim().replace(',', '.')
  if (!text) return null
  const price = Number(text)
  return Number.isFinite(price) ? price : null
}

function dayDistance(iso) {
  return Math.floor((Date.now() - Date.parse(`${iso}T00:00:00Z`)) / 86_400_000)
}

function pctText(value) {
  return `${(value * 100).toFixed(1).replace('.', ',')} %`
}

function shortList(items, limit = 6) {
  if (items.length <= limit) return items.join(', ')
  return `${items.slice(0, limit).join(', ')} (+${items.length - limit})`
}

let history = { headers: [], records: [] }
let historyReadable = false
try {
  history = readCSV(HISTORY_FILE)
  historyReadable = true
} catch (error) {
  fail('history.csv legible', error.message)
}

if (historyReadable) {
  const header = history.headers.join(',')
  if (header === EXPECTED_HEADER.join(',')) {
    ok('history.csv · cabecera')
  } else {
    fail('history.csv · cabecera', header || '(vacía)')
  }
}

const rows = history.records
const validDates = [...new Set(rows.filter((row) => validISODate(row.fecha)).map((row) => row.fecha))].sort()
const latestDate = validDates.length ? validDates[validDates.length - 1] : null
const previousDate = validDates.length >= 2 ? validDates[validDates.length - 2] : null

/* ------------------------------------------------------------------ */
/* history.csv: fechas, precios y duplicados                          */
/* ------------------------------------------------------------------ */
if (historyReadable) {
  const invalidDates = []
  const invalidPrices = []
  const duplicates = []
  const seen = new Map()

  for (const row of rows) {
    if (!validISODate(row.fecha)) {
      invalidDates.push(`${row.fecha || '(vacía)'} · SKU ${row.sku || '—'}`)
    }
    const price = parsePrice(row.precio)
    if (price === null || price < MIN_PRICE || price > MAX_PRICE) {
      invalidPrices.push(
        `${row.fecha || '(sin fecha)'} · SKU ${row.sku || '—'} · ${row.precio || '(vacío)'}`
      )
    }
    const key = `${row.fecha}\u0000${row.sku}`
    const count = (seen.get(key) || 0) + 1
    seen.set(key, count)
    if (count === 2) duplicates.push(`${row.fecha} · SKU ${row.sku}`)
  }

  if (invalidDates.length) {
    fail('Fechas AAAA-MM-DD', shortList(invalidDates))
  } else {
    ok('Fechas AAAA-MM-DD', `${rows.length} filas`)
  }

  if (invalidPrices.length) {
    fail(`Precios numéricos entre ${MIN_PRICE} y ${MAX_PRICE} €`, shortList(invalidPrices))
  } else {
    ok(`Precios numéricos entre ${MIN_PRICE} y ${MAX_PRICE} €`)
  }

  if (duplicates.length) {
    fail('Filas duplicadas (fecha + SKU)', shortList(duplicates))
  } else {
    ok('Filas duplicadas (fecha + SKU)')
  }
}

/* ------------------------------------------------------------------ */
/* products.json                                                      */
/* ------------------------------------------------------------------ */
let products = null
let metadataValid = false
try {
  const parsed = JSON.parse(fs.readFileSync(PRODUCTS_FILE, 'utf8'))
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    products = parsed
    metadataValid = true
    ok('products.json válido', `${Object.keys(products).length} SKUs`)
  } else {
    fail('products.json válido', 'se esperaba un objeto SKU → metadatos')
  }
} catch (error) {
  fail('products.json válido', error.message)
}

function metadataFor(sku) {
  if (!products || !Object.prototype.hasOwnProperty.call(products, sku)) return null
  const item = products[sku]
  if (!item || typeof item !== 'object') return null
  return item
}

/* ------------------------------------------------------------------ */
/* Último scrape: metadatos, nombre, URL y volumen                    */
/* ------------------------------------------------------------------ */
const lastRows = latestDate ? rows.filter((row) => row.fecha === latestDate) : []
const lastSkus = [...new Set(lastRows.map((row) => String(row.sku)))]
const previousSkus = previousDate
  ? new Set(rows.filter((row) => row.fecha === previousDate).map((row) => String(row.sku)))
  : new Set()

const missingMetadata = lastSkus.filter((sku) => !metadataFor(sku))
const missingShare = lastSkus.length ? missingMetadata.length / lastSkus.length : 0

if (!lastSkus.length) {
  fail('Último scrape con SKUs', 'no hay fechas válidas con filas')
} else if (missingShare > MISSING_METADATA_LIMIT) {
  fail(
    'SKUs del último scrape sin metadatos',
    `${missingMetadata.length}/${lastSkus.length} (${pctText(missingShare)}) · ${shortList(
      missingMetadata
    )}`
  )
} else if (missingMetadata.length) {
  warn(
    'SKUs del último scrape sin metadatos',
    `${missingMetadata.length}/${lastSkus.length} · ${shortList(missingMetadata)}`
  )
} else {
  ok('SKUs del último scrape sin metadatos', `${lastSkus.length}/${lastSkus.length}`)
}

if (lastSkus.length) {
  const badRecords = []
  const wrongNames = []

  for (const sku of lastSkus) {
    const item = metadataFor(sku)
    if (!item) continue
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    const url = typeof item.url === 'string' ? item.url.trim() : ''
    if (!name || !url.startsWith('https://www.pccomponentes.com/')) {
      badRecords.push(`${sku} · ${name || '(sin nombre)'} · ${url || '(sin URL)'}`)
    }
    if (!name || !RTX_5070_RE.test(name)) {
      wrongNames.push(`${sku} · ${name || '(sin nombre)'}`)
    }
  }

  if (badRecords.length) {
    fail('Metadatos del último scrape (nombre y URL)', shortList(badRecords, 8))
  } else {
    ok('Metadatos del último scrape (nombre y URL)')
  }

  if (wrongNames.length) {
    fail(
      'Nombre del último scrape contiene RTX 5070 (no Ti)',
      shortList(wrongNames, 8)
    )
  } else {
    ok('Nombre del último scrape contiene RTX 5070 (no Ti)')
  }
}

let previousCount = previousSkus.size
const dropRatio =
  previousCount > 0 && lastSkus.length ? (previousCount - lastSkus.length) / previousCount : 0

let ignoredDates = []
try {
  if (fs.existsSync(IGNORE_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(IGNORE_FILE, 'utf8'))
    if (Array.isArray(parsed)) {
      ignoredDates = parsed.filter((value) => typeof value === 'string')
    }
  }
} catch (error) {
  warn('data/validation-ignore.json legible', error.message)
}

if (!previousCount) {
  ok('Variación del nº de SKUs', 'sin scrape anterior comparable')
} else if (dropRatio > DROP_ERROR_LIMIT) {
  if (latestDate && ignoredDates.includes(latestDate)) {
    ok('Variación del nº de SKUs', `${pctText(dropRatio)} · fecha ignorada`)
  } else {
    fail(
      'Caída del nº de SKUs ≤ 25 %',
      `${previousCount} → ${lastSkus.length} (${pctText(dropRatio)})`
    )
  }
} else if (dropRatio >= DROP_WARN_LIMIT) {
  warn(
    'Caída del nº de SKUs',
    `${previousCount} → ${lastSkus.length} (${pctText(dropRatio)})`
  )
} else {
  ok(
    'Variación del nº de SKUs',
    `${previousCount} → ${lastSkus.length} (${pctText(Math.max(0, dropRatio))})`
  )
}

/* ------------------------------------------------------------------ */
/* Cambios de precio > 60 % entre scrapes consecutivos                */
/* ------------------------------------------------------------------ */
if (validDates.length >= 2) {
  const pricesByDate = new Map(validDates.map((date) => [date, new Map()]))
  for (const row of rows) {
    const bucket = pricesByDate.get(row.fecha)
    if (!bucket) continue
    const price = parsePrice(row.precio)
    if (price === null) continue
    bucket.set(String(row.sku), price)
  }

  const jumps = []
  for (let index = 1; index < validDates.length; index += 1) {
    const previous = pricesByDate.get(validDates[index - 1])
    const current = pricesByDate.get(validDates[index])
    for (const [sku, price] of current) {
      if (!previous.has(sku)) continue
      const before = previous.get(sku)
      if (!before) continue
      const change = (price - before) / before
      if (Math.abs(change) > PRICE_CHANGE_WARN) {
        jumps.push(
          `${validDates[index]} · SKU ${sku} · ${before.toFixed(2)} € → ${price.toFixed(2)} € (${pctText(
            change
          )})`
        )
      }
    }
  }

  if (jumps.length) {
    warn('Cambios de precio > 60 % entre scrapes', shortList(jumps, 8))
  } else {
    ok('Cambios de precio > 60 % entre scrapes')
  }
}

/* ------------------------------------------------------------------ */
/* scrapes.csv: productos guardados vs anunciados                     */
/* ------------------------------------------------------------------ */
try {
  if (fs.existsSync(SCRAPES_FILE)) {
    const scrapesCSV = readCSV(SCRAPES_FILE)
    const records = scrapesCSV.records.filter((record) => String(record.fecha || '').trim())
    const last = records[records.length - 1]
    if (!last) {
      warn('scrapes.csv · última fila', 'sin filas')
    } else {
      const saved = Number(last.productos_guardados)
      const announced = Number(last.articulos_anunciados)
      if (!Number.isFinite(saved) || !Number.isFinite(announced)) {
        warn(
          'scrapes.csv · última fila',
          `productos_guardados=${last.productos_guardados} · articulos_anunciados=${last.articulos_anunciados}`
        )
      } else if (saved < announced * 0.97) {
        warn(
          'scrapes.csv · productos guardados ≥ 97 % anunciados',
          `${saved} de ${announced} (${pctText(announced ? saved / announced : 0)})`
        )
      } else {
        ok(
          'scrapes.csv · productos guardados ≥ 97 % anunciados',
          `${saved} de ${announced}`
        )
      }
    }
  } else {
    warn('scrapes.csv · última fila', 'archivo no encontrado')
  }
} catch (error) {
  warn('scrapes.csv · última fila', error.message)
}

/* ------------------------------------------------------------------ */
/* Antigüedad del último scrape                                       */
/* ------------------------------------------------------------------ */
if (!latestDate) {
  fail('Antigüedad del último scrape', 'sin fechas válidas')
} else {
  const days = dayDistance(latestDate)
  if (days > STALE_DAYS) {
    warn('Último scrape ≤ 3 días', `hace ${days} días (${latestDate})`)
  } else {
    ok('Último scrape ≤ 3 días', `${latestDate} · hace ${Math.max(0, days)} días`)
  }
}

/* ------------------------------------------------------------------ */
/* Salida                                                             */
/* ------------------------------------------------------------------ */
const status = errors.length ? 'error' : 'ok'
const report = {
  status,
  checkedAt: new Date().toISOString(),
  scrapes: validDates.map((date) => ({
    date,
    skus: new Set(rows.filter((row) => row.fecha === date).map((row) => String(row.sku))).size,
  })),
  errors,
  warnings,
}

fs.mkdirSync(OUT_DIR, { recursive: true })
fs.writeFileSync(OUTPUT_FILE, `${JSON.stringify(report, null, 2)}\n`)

const marks = { ok: '✓', warn: '⚠', error: '✗' }
const labels = { ok: 'OK', warn: 'AVISO', error: 'ERROR' }
const nameWidth = Math.max(12, ...checks.map((item) => item.name.length))
console.log(`\nValidación de datos · ${report.checkedAt}`)
console.log(`DATA_DIR: ${DATA_DIR}`)
console.log(`Salida:   ${OUTPUT_FILE}\n`)
console.log(`${'Comprobación'.padEnd(nameWidth)}  Marca  Estado  Detalle`)
console.log(`${'-'.repeat(nameWidth)}  -----  ------  -------`)
for (const item of checks) {
  console.log(
    `${item.name.padEnd(nameWidth)}  ${marks[item.status]}      ${labels[item.status].padEnd(
      6
    )}  ${item.detail || ''}`
  )
}
console.log(
  `\n${errors.length} error${errors.length === 1 ? '' : 'es'} · ${warnings.length} aviso${
    warnings.length === 1 ? '' : 's'
  }`
)
if (errors.length) {
  console.log('\nErrores:')
  for (const error of errors) console.log(`  · ${error}`)
}
if (warnings.length) {
  console.log('\nAvisos:')
  for (const warning of warnings) console.log(`  · ${warning}`)
}

process.exit(errors.length ? 1 : 0)
