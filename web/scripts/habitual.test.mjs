import { test } from 'node:test'
import assert from 'node:assert/strict'
import { habitualStats } from './habitual.mjs'

test('pico y vuelta: la mediana evita una falsa gran bajada', () => {
  // 7 observaciones a 3.412, un pico a 3.999 y vuelta a 3.382.
  const stats = habitualStats([3412, 3412, 3412, 3412, 3412, 3412, 3412, 3999, 3382])
  assert.equal(stats.level, 3412)
  assert.equal(stats.abs, -30)
  assert.equal(stats.pct, -0.88)
  assert.ok(Math.abs(stats.pct) < 1)
})

test('bajada sostenida: −10 % frente al nivel habitual', () => {
  const stats = habitualStats([1000, 1000, 1000, 1000, 1000, 1000, 1000, 900])
  assert.equal(stats.level, 1000)
  assert.equal(stats.abs, -100)
  assert.equal(stats.pct, -10)
})

test('menos de 3 observaciones: se usa el scrape anterior', () => {
  const stats = habitualStats([1000, 1000, 900])
  assert.equal(stats.level, 1000)
  assert.equal(stats.abs, -100)
  assert.equal(stats.pct, -10)
})

test('variaciones de menos de 1 € no cuentan como movimiento', () => {
  const stats = habitualStats([1000, 1000, 1000, 1000, 1000.5])
  assert.equal(stats.level, 1000)
  assert.equal(stats.abs, 0.5)
  assert.ok(Math.abs(stats.abs) < 1)
})
