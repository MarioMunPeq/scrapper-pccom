#!/usr/bin/env node
/**
 * Auditoría de datos de la web.
 *
 * Imprime, sin generar nada fuera de web/public/data:
 *   · filas de data/history.csv por fecha (filas, SKUs únicos, SKUs con precio)
 *   · nº de SKUs de data/products.json
 *   · nº de productos de web/public/data/prices.json (regenerado antes)
 *   · cobertura del último scrape: SKUs, metadatos y N final de la web
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const WEB_ROOT = path.resolve(SCRIPT_DIR, '..')
const REPO_ROOT = path.resolve(WEB_ROOT, '..')
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(REPO_ROOT, 'data')
const PUBLIC_DATA = path.join(WEB_ROOT, 'public', 'data')

// Siempre se regeneran los JSON antes de auditar: nunca se leen ficheros viejos.
const build = spawnSync(process.execPath, [path.join(SCRIPT_DIR, 'build-prices.js')], {
  cwd: WEB_ROOT,
  env: { ...process.env, OUT_DIR: PUBLIC_DATA },
  encoding: 'utf-8',
})
if (build.status !== 0) {
  console.error('build-prices.js falló: no se audita con datos obsoletos.')
  if (build.stdout) console.error(build.stdout.trim())
  if (build.stderr) console.error(build.stderr.trim())
  process.exit(build.status ?? 1)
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
        } else inQuotes = false
      } else field += ch
      continue
    }
    if (ch === '"') inQuotes = true
    else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\r') {
      // ignorar
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  if (!rows.length) return []
  const headers = rows[0].map((h) => h.trim())
  return rows.slice(1)
    .filter((values) => !values.every((v) => String(v).trim() === ''))
    .map((values) => Object.fromEntries(headers.map((h, i) => [h, i < values.length ? values[i] : ''])))
}

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'))
  } catch {
    return fallback
  }
}

function pct(part, total) {
  return total ? `${((part / total) * 100).toFixed(1)} %` : '—'
}

console.log('AUDITORÍA DE DATOS · tracker/5070')
console.log('='.repeat(72))
console.log(`DATA_DIR: ${DATA_DIR}`)

const historyFile = path.join(DATA_DIR, 'history.csv')
const productsFile = path.join(DATA_DIR, 'products.json')
const rawHistory = fs.existsSync(historyFile) ? parseCSV(fs.readFileSync(historyFile, 'utf-8')) : []
const rows = rawHistory.filter((row) => row.fecha && row.sku)
const products = readJSON(productsFile, {})
const prices = readJSON(path.join(PUBLIC_DATA, 'prices.json'), [])
const meta = readJSON(path.join(PUBLIC_DATA, 'meta.json'), null)

const byDate = new Map()
for (const row of rows) {
  if (!byDate.has(row.fecha)) byDate.set(row.fecha, [])
  byDate.get(row.fecha).push(row)
}

console.log('\n1) history.csv por fecha')
console.log('fecha       filas  SKUs  con precio  primera hora  última hora')
for (const date of [...byDate.keys()].sort()) {
  const dateRows = byDate.get(date)
  const skus = new Set(dateRows.map((row) => String(row.sku)))
  const withPrice = new Set(
    dateRows.filter((row) => String(row.precio || '').trim() !== '').map((row) => String(row.sku))
  )
  const times = dateRows.map((row) => row.hora).filter(Boolean).sort()
  console.log(
    `${date}  ${String(dateRows.length).padStart(5)}  ${String(skus.size).padStart(4)}  ${String(
      withPrice.size
    ).padStart(10)}  ${String(times[0] || '—').padStart(12)}  ${String(times[times.length - 1] || '—').padStart(10)}`
  )
}

console.log('\n2) Metadatos')
console.log(`SKUs en data/products.json ................ ${Object.keys(products).length}`)
console.log(`Productos en public/data/prices.json ...... ${prices.length}`)
console.log(`  · activos (presentes en el último scrape) ${prices.filter((p) => !p.isDiscontinued).length}`)
console.log(`  · descatalogados ........................ ${prices.filter((p) => p.isDiscontinued).length}`)
console.log(`  · con precio ............................ ${prices.filter((p) => p.currentPrice !== null).length}`)

if (meta) {
  console.log(`Último scrape (meta) ...................... ${meta.lastScrape} ${meta.lastScrapeTime || ''}`)
  console.log(`N (activos del último scrape) ............. ${meta.totals.active}`)
  console.log(`Con precio en el último scrape ............ ${meta.totals.withPrice}`)
} else {
  const lastDate = [...byDate.keys()].sort().pop() || null
  const lastSkus = lastDate ? new Set(byDate.get(lastDate).map((row) => String(row.sku))) : new Set()
  const active = prices.filter((p) => p.lastSeen === lastDate)
  console.log(`Último scrape ............................ ${lastDate || 'sin datos'}`)
  console.log(`SKUs presentes en el último scrape ........ ${lastSkus.size}`)
  console.log(`N (fichas con lastSeen = último scrape) ... ${active.length}`)
  console.log(`Con precio en el último scrape ............ ${active.filter((p) => p.currentPrice !== null).length}`)
}

console.log('\n3) Último scrape de history.csv')
const lastDate = [...byDate.keys()].sort().pop() || null
const lastRows = lastDate ? byDate.get(lastDate) : []
const lastSkus = new Set(lastRows.map((row) => String(row.sku)))
const withMetadata = [...lastSkus].filter((sku) => {
  const item = products[sku]
  return Boolean(item && item.name)
})
const withMetadataSet = new Set(withMetadata)
const missingMetadata = [...lastSkus].filter((sku) => !withMetadataSet.has(sku))
const nWeb = meta && meta.totals ? meta.totals.active : prices.filter((p) => p.lastSeen === lastDate).length

console.log(`  Fecha del último scrape ................. ${lastDate || 'sin datos'}`)
console.log(`  SKUs del scrape ......................... ${lastSkus.size}`)
console.log(`  SKUs con metadatos en products.json ..... ${withMetadata.length}`)
console.log(`  SKUs sin metadatos ...................... ${missingMetadata.length}`)
if (missingMetadata.length) {
  console.log(`  Sin metadatos: ${missingMetadata.join(', ')}`)
}
console.log(`  N final de la web (activos) ............. ${nWeb}`)
if (lastDate && nWeb !== lastSkus.size) {
  console.log(
    `  AVISO: la web muestra ${nWeb} activos y el scrape tiene ${lastSkus.size} SKUs. ` +
      'Revisa los SKUs sin metadatos y el build de prices.json.'
  )
}
