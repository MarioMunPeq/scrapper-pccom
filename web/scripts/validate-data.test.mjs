import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const script = path.join(here, 'validate-data.mjs')
const HEADER = 'fecha,hora,sku,precio,precio_anterior,descuento,disponibilidad'

function productName(index) {
  return `PC Test ${index} · Intel Core i5 · 16GB · 1TB SSD · RTX 5070 12GB`
}

function productSku(index) {
  return `SKU-${String(index).padStart(3, '0')}`
}

function productMetadata(index) {
  return {
    name: productName(index),
    url: `https://www.pccomponentes.com/pc-test-${index}-rtx-5070`,
  }
}

function buildDataset({ previous = 40, last = 40, price = 1000, mutate } = {}) {
  const previousDate = '2026-12-01'
  const lastDate = '2026-12-02'
  const rows = [`${HEADER}\n`]
  const products = {}
  const max = Math.max(previous, last)

  for (let index = 1; index <= max; index += 1) {
    const sku = productSku(index)
    const metadata = productMetadata(index)
    products[sku] = metadata
    if (index <= previous) {
      rows.push(`${previousDate},08:00:00,${sku},${price + index},,0,"En stock"\n`)
    }
    if (index <= last) {
      rows.push(`${lastDate},08:00:00,${sku},${price + index},,0,"En stock"\n`)
    }
  }

  const data = {
    history: rows.join(''),
    products,
    scrapes: `fecha,hora,productos_guardados,articulos_anunciados,paginas\n${lastDate},08:00:00,${last},${last},1\n`,
  }

  if (mutate) mutate(data)
  return data
}

function runValidator(t, data) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pccom-validate-'))
  const out = path.join(dir, 'out')
  fs.writeFileSync(path.join(dir, 'history.csv'), data.history)
  fs.writeFileSync(path.join(dir, 'products.json'), JSON.stringify(data.products))
  fs.writeFileSync(path.join(dir, 'scrapes.csv'), data.scrapes)
  if (data.ignore !== undefined) {
    fs.writeFileSync(path.join(dir, 'validation-ignore.json'), JSON.stringify(data.ignore))
  }
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const result = spawnSync(process.execPath, [script], {
    env: { ...process.env, DATA_DIR: dir, OUT_DIR: out },
    encoding: 'utf8',
  })
  const reportPath = path.join(out, 'validation.json')
  const report = fs.existsSync(reportPath)
    ? JSON.parse(fs.readFileSync(reportPath, 'utf8'))
    : null
  return { status: result.status, stdout: result.stdout, report }
}

test('dataset válido: termina con código 0 y sin errores', (t) => {
  const run = runValidator(t, buildDataset())
  assert.equal(run.status, 0, run.stdout)
  assert.ok(run.report)
  assert.equal(run.report.status, 'ok')
  assert.deepEqual(run.report.errors, [])
})

test('fila duplicada: termina con código 1', (t) => {
  const data = buildDataset()
  data.history += '2026-12-02,08:05:00,SKU-001,1001,,0,"En stock"\n'
  const run = runValidator(t, data)
  assert.equal(run.status, 1, run.stdout)
  assert.ok(run.report.errors.some((error) => /duplicad/i.test(error)))
})

test('nombre con RTX 5060: termina con código 1', (t) => {
  const data = buildDataset({
    mutate: (dataset) => {
      dataset.products['SKU-003'].name = 'PC Test 3 · Intel Core i5 · RTX 5060 8GB'
    },
  })
  const run = runValidator(t, data)
  assert.equal(run.status, 1, run.stdout)
  assert.ok(run.report.errors.some((error) => /RTX 5070/i.test(error)))
})

test('caída del 30 % del nº de SKUs: termina con código 1', (t) => {
  const run = runValidator(t, buildDataset({ previous: 40, last: 28 }))
  assert.equal(run.status, 1, run.stdout)
  assert.ok(run.report.errors.some((error) => /Caída del nº de SKUs/i.test(error)))
})

test('URL que no es de pccomponentes: termina con código 1', (t) => {
  const data = buildDataset({
    mutate: (dataset) => {
      dataset.products['SKU-004'].url = 'https://example.com/pc'
    },
  })
  const run = runValidator(t, data)
  assert.equal(run.status, 1, run.stdout)
  assert.ok(run.report.errors.some((error) => /URL/i.test(error)))
})

test('fecha mal formada: termina con código 1', (t) => {
  const data = buildDataset()
  data.history += '02/12/2026,08:00:00,SKU-005,1005,,0,"En stock"\n'
  const run = runValidator(t, data)
  assert.equal(run.status, 1, run.stdout)
  assert.ok(run.report.errors.some((error) => /Fechas AAAA-MM-DD/i.test(error)))
})

test('5 % de SKUs sin metadatos: termina con código 1', (t) => {
  const data = buildDataset({
    mutate: (dataset) => {
      delete dataset.products['SKU-001']
      delete dataset.products['SKU-002']
    },
  })
  const run = runValidator(t, data)
  assert.equal(run.status, 1, run.stdout)
  assert.ok(run.report.errors.some((error) => /sin metadatos/i.test(error)))
})

test('caída del 12 %: pasa con aviso', (t) => {
  const run = runValidator(t, buildDataset({ previous: 50, last: 44 }))
  assert.equal(run.status, 0, run.stdout)
  assert.ok(run.report)
  assert.ok(run.report.warnings.some((warning) => /Caída del nº de SKUs/i.test(warning)))
})
