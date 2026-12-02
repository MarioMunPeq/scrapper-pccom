import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { BLACK_FRIDAY, buildAnalysis } from './build-analysis.mjs'

const BASELINE = '2026-11-26'
const CM = '2026-11-30'

function writeDataset({ dates, count = 60, priceFor, nameFor }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pccom-analysis-'))
  const products = {}
  const lines = ['fecha,hora,sku,precio,precio_anterior,descuento,disponibilidad']

  for (let index = 0; index < count; index++) {
    const sku = `SYN-${String(index + 1).padStart(3, '0')}`
    const name = nameFor ? nameFor(index) : `PC Sintético ${index + 1} RTX 5070`
    products[sku] = { name, url: `https://example.com/${sku}` }
    for (const date of dates) {
      const price = priceFor(index, date)
      if (price === null || price === undefined) continue
      const pvpr = Math.round(price * 1.2 * 100) / 100
      lines.push(`${date},08:00:00,${sku},${price.toFixed(2)},${pvpr.toFixed(2)},0,En stock`)
    }
  }

  fs.writeFileSync(path.join(dir, 'history.csv'), lines.join('\n'))
  fs.writeFileSync(path.join(dir, 'products.json'), JSON.stringify(products))
  return dir
}

function analyse(dataset) {
  const dir = writeDataset(dataset)
  try {
    return buildAnalysis({ dataDir: dir, productsFallback: path.join(dir, 'products.json') })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('(a) todos los precios bajan un 10 % en Black Friday', () => {
  const analysis = analyse({
    dates: [BASELINE, BLACK_FRIDAY, CM, '2026-12-01'],
    priceFor: (_index, date) => (date === BASELINE ? 100 : 90),
  })

  const bf = analysis.scrapes.find((scrape) => scrape.date === BLACK_FRIDAY)
  assert.ok(bf)
  assert.equal(bf.basket, 60)
  assert.equal(bf.index, 90)
  assert.equal(bf.cheaperPct, 100)
  assert.equal(analysis.summary.patterns['rebaja-real'].count, 60)
  assert.equal(analysis.summary.verdict.label, 'Bajada generalizada')
})

test('(b) subida previa del 20 % y vuelta a la base en Black Friday', () => {
  const analysis = analyse({
    dates: ['2026-11-23', BASELINE, BLACK_FRIDAY, CM],
    priceFor: (_index, date) => {
      if (date === '2026-11-23') return 100
      if (date === BASELINE) return 120
      return 100
    },
  })

  const bf = analysis.scrapes.find((scrape) => scrape.date === BLACK_FRIDAY)
  assert.ok(bf)
  assert.equal(bf.index, 100)
  assert.equal(analysis.summary.patterns['subio-y-bajo'].count, 60)
  assert.equal(analysis.summary.patterns['rebaja-real'].count, 0)
  assert.ok(analysis.skus.every((sku) => sku.pattern === 'subio-y-bajo'))
  assert.equal(analysis.summary.verdict.label, 'Sin cambios apreciables')
})

test('(c) precios planos', () => {
  const analysis = analyse({
    dates: [BASELINE, BLACK_FRIDAY, CM],
    priceFor: () => 100,
  })

  assert.equal(analysis.summary.patterns['sin-movimiento'].count, 60)
  assert.equal(analysis.summary.verdict.label, 'Sin cambios apreciables')
  assert.ok(analysis.scrapes.every((scrape) => scrape.index === 100))
})

test('(d) la composición cambiante solo cuenta los SKU presentes en la base', () => {
  const baselineSkus = 120
  const common = 60
  const analysis = analyse({
    dates: [BASELINE, BLACK_FRIDAY],
    count: baselineSkus + 60,
    priceFor: (index, date) => {
      if (index < baselineSkus) {
        if (date === BLACK_FRIDAY && index >= common) return null
        return 100
      }
      // SKUs nuevos que no estaban en la base: nunca deben entrar en la cesta.
      return date === BLACK_FRIDAY ? 50 : null
    },
  })

  const bf = analysis.scrapes.find((scrape) => scrape.date === BLACK_FRIDAY)
  assert.ok(bf)
  assert.equal(bf.basket, common)
  assert.equal(bf.index, 100)
  assert.equal(analysis.skus.length, common)
  assert.equal(analysis.summary.verdict.label, 'Sin cambios apreciables')
})

test('(e) sin scrape de Black Friday no hay veredicto', () => {
  const analysis = analyse({
    dates: ['2026-11-23', BASELINE, '2026-11-28'],
    priceFor: () => 100,
  })

  assert.equal(analysis.summary.verdict.label, 'Datos insuficientes')
  assert.equal(analysis.summary.indexBf, null)
  assert.match(analysis.summary.verdict.reason, /No hay scrape del 2026-11-27/)
})
