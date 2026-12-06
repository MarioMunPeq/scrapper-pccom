import { execFileSync, spawn } from 'node:child_process'
import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const dist = path.join(root, 'dist')
const BASE_PATH = '/scrapper-pccom/'

const results = []
let failures = 0

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  const mark = ok ? '  ok ' : ' FAIL'
  console.log(`${mark} ${name}${detail ? ` — ${detail}` : ''}`)
}

function section(title) {
  console.log(`\n== ${title} ==`)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

async function waitForUrl(url, timeout = 60000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) })
      if (response.ok) return true
    } catch {
      /* todavía no escucha */
    }
    await sleep(250)
  }
  return false
}

async function startPreview() {
  const port = await freePort()
  const command = `npx vite preview --port ${port} --strictPort --host 127.0.0.1`
  const proc = spawn(command, { cwd: root, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  proc.stdout.on('data', (chunk) => (log += chunk.toString()))
  proc.stderr.on('data', (chunk) => (log += chunk.toString()))
  const url = `http://127.0.0.1:${port}${BASE_PATH}`
  const ready = await waitForUrl(url)
  if (!ready) {
    proc.kill()
    throw new Error(`vite preview no arrancó en 60 s.\n${log}`)
  }
  return { proc, url, port }
}

function stopProcess(proc) {
  if (!proc || proc.exitCode !== null) return
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    proc.kill('SIGTERM')
  }
}

/* ------------------------------------------------------------------ */
/* Servidor estático para los datasets sintéticos                     */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
}

function serveStatic(dir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const raw = decodeURIComponent((req.url || '/').split('?')[0])
      const safe = path.normalize(raw).replace(/^(\.\.[/\\])+/, '')
      let file = path.join(dir, safe)
      if (!file.startsWith(dir)) {
        res.writeHead(403).end('forbidden')
        return
      }
      try {
        if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html')
        if (!fs.existsSync(file)) {
          res.writeHead(404).end('not found')
          return
        }
        const body = fs.readFileSync(file)
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' })
        res.end(body)
      } catch {
        res.writeHead(500).end('error')
      }
    })
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({ server, port })
    })
  })
}

/* ------------------------------------------------------------------ */
/* Utilidades de página                                               */
/* ------------------------------------------------------------------ */

async function newPage(browser, viewport) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    hasTouch: viewport.width < 640,
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(String(error)))
  return { context, page, errors }
}

async function go(page, url, selector) {
  await page.goto(url, { waitUntil: 'load' })
  await page.waitForSelector(selector, { timeout: 20000 })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(120)
}

async function measure(page) {
  return page.evaluate(() => {
    const rect = (selector) => {
      const el = document.querySelector(selector)
      if (!el) return null
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') return null
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1) return null
      return {
        x: Math.round(r.x * 10) / 10,
        y: Math.round(r.y * 10) / 10,
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
        right: Math.round(r.right * 10) / 10,
      }
    }
    const containerEl = document.querySelector('.page .container') || document.querySelector('main .container')
    let container = null
    if (containerEl) {
      const style = getComputedStyle(containerEl)
      const box = containerEl.getBoundingClientRect()
      container = {
        width: Math.round((box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) * 10) / 10,
        outerWidth: Math.round(box.width * 10) / 10,
      }
    }
    const grid = document.querySelector('.product-grid')
    return {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      container,
      header: rect('.site-header'),
      headerInner: rect('.site-header__inner'),
      tabBar: rect('.tab-bar'),
      grid: rect('.product-grid'),
      card: rect('[data-card="true"]'),
      filters: rect('.filters'),
      columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
      headerPosition: (() => {
        const el = document.querySelector('.site-header')
        return el ? getComputedStyle(el).position : null
      })(),
      staleStrip: Boolean(document.querySelector('.stale-strip')),
      fonts: {
        geist: document.fonts.check('16px "Geist Variable"'),
        geistMono: document.fonts.check('16px "Geist Mono Variable"'),
        instrument: document.fonts.check('16px "Instrument Serif"'),
        body: getComputedStyle(document.body).fontFamily,
        h1: (() => {
          const el = document.querySelector('h1')
          return el ? getComputedStyle(el).fontFamily : null
        })(),
      },
    }
  })
}

async function fontIssues(page) {
  return page.evaluate(() => {
    const issues = []
    const seen = new Set()
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode
      const text = (node.nodeValue || '').trim()
      if (!text) continue
      const el = node.parentElement
      if (!el || seen.has(el)) continue
      seen.add(el)
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      if (Number.parseFloat(style.opacity) === 0) continue
      const box = el.getBoundingClientRect()
      if (box.width < 1 || box.height < 1) continue
      const size = Number.parseFloat(style.fontSize)
      if (!Number.isFinite(size) || size >= 11) continue
      if (el.closest('[data-micro="true"]')) continue
      issues.push({
        text: text.slice(0, 48),
        size,
        tag: el.tagName.toLowerCase(),
        cls: (el.getAttribute('class') || '').slice(0, 60),
      })
    }
    return issues
  })
}

async function overflowIssues(page) {
  return page.evaluate(() => {
    const issues = []
    const vw = window.innerWidth
    for (const el of document.querySelectorAll('body *')) {
      const tag = el.tagName.toLowerCase()
      if (tag !== 'svg' && el.closest('svg')) continue
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      if (style.position === 'fixed') continue
      const box = el.getBoundingClientRect()
      if (box.width < 1 || box.height < 1) continue
      if (el.classList.contains('home-glow')) continue
      if (el.closest('.chart')) continue
      let scroller = el.parentElement
      let insideScroller = false
      while (scroller && scroller !== document.body) {
        const scrollerStyle = getComputedStyle(scroller)
        if (
          (scrollerStyle.overflowX === 'auto' || scrollerStyle.overflowX === 'scroll') &&
          scroller.scrollWidth > scroller.clientWidth + 1
        ) {
          insideScroller = true
          break
        }
        scroller = scroller.parentElement
      }
      if (insideScroller) continue
      if (box.right > vw + 4 || box.left < -4) {
        issues.push({
          tag,
          cls: (el.getAttribute('class') || '').slice(0, 60),
          left: Math.round(box.left),
          right: Math.round(box.right),
        })
      }
    }
    return issues.slice(0, 8)
  })
}

async function contrastIssues(page) {
  return page.evaluate(() => {
    const parse = (value) => {
      const match = value.match(/rgba?\(([^)]+)\)/)
      if (!match) return null
      const parts = match[1]
        .split(/[ ,/]+/)
        .filter(Boolean)
        .map(Number)
      if (parts.length < 3 || parts.some((part) => !Number.isFinite(part))) return null
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }
    }
    const blend = (top, bottom) => ({
      r: top.r * top.a + bottom.r * (1 - top.a),
      g: top.g * top.a + bottom.g * (1 - top.a),
      b: top.b * top.a + bottom.b * (1 - top.a),
      a: 1,
    })
    const luminance = ({ r, g, b }) => {
      const channel = (value) => {
        const v = value / 255
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
    }
    const background = (el) => {
      const layers = []
      let node = el
      while (node && node !== document.documentElement) {
        const color = parse(getComputedStyle(node).backgroundColor)
        if (color && color.a > 0) layers.push(color)
        if (color && color.a >= 1) break
        node = node.parentElement
      }
      let base = { r: 11, g: 12, b: 14, a: 1 }
      for (let index = layers.length - 1; index >= 0; index -= 1) base = blend(layers[index], base)
      return base
    }

    const selectors = [
      '.hero__lead',
      '.eyebrow',
      '.section-head__note',
      '.mono-label',
      '.card__title a',
      '.card__price',
      '.card__specs .chip-spec',
      '.card__availability',
      '.card__spark-note',
      '.movement__name',
      '.movement__meta',
      '.range-row__label',
      '.range-row__count',
      '.range-row__pct',
      '.catalog-head__note',
      '.results-bar__count',
      '.check-row__text',
      '.check-row__count',
      '.filter-group__title',
      '.sort-btn__value',
      '.stat__key',
      '.stat__value',
      '.facts__key',
      '.facts__value',
      '.site-footer__left',
      '.site-footer__updated',
      '.site-nav__link',
      '.tab-bar__item',
      '.site-header__mobile-date',
      '.pagination__info',
      '.page-btn',
      '.hero-panel__key',
      '.hero-panel__figure',
      '.hero-panel__foot',
    ]

    const issues = []
    for (const selector of selectors) {
      for (const el of document.querySelectorAll(selector)) {
        const text = (el.textContent || '').trim()
        if (!text) continue
        const style = getComputedStyle(el)
        if (style.display === 'none' || style.visibility === 'hidden') continue
        if (Number.parseFloat(style.opacity) === 0) continue
        const box = el.getBoundingClientRect()
        if (box.width < 1 || box.height < 1) continue
        const fg = parse(style.color)
        if (!fg) continue
        const bg = background(el)
        const effective = fg.a < 1 ? blend(fg, bg) : fg
        const l1 = luminance(effective)
        const l2 = luminance(bg)
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
        const size = Number.parseFloat(style.fontSize)
        const weight = Number.parseInt(style.fontWeight, 10) || 400
        const large = size >= 24 || (size >= 18.66 && weight >= 700)
        const required = large ? 3 : 4.5
        if (ratio + 0.01 < required) {
          issues.push({
            selector,
            text: text.slice(0, 36),
            ratio: Math.round(ratio * 100) / 100,
            required,
            size,
          })
        }
      }
    }
    return issues.slice(0, 10)
  })
}

async function chartMetrics(page) {
  return page.evaluate(() => {
    const read = (axis) =>
      [...document.querySelectorAll(`.chart__axis-text[data-axis="${axis}"]`)].map((el) => ({
        text: (el.textContent || '').trim(),
        size: Number.parseFloat(getComputedStyle(el).fontSize),
      }))
    return {
      hasChart: Boolean(document.querySelector('.chart')),
      y: read('y'),
      x: read('x'),
      future: Boolean(document.querySelector('.chart__future')),
      gaps: document.querySelectorAll('.chart__line--gap').length,
      milestones: [...document.querySelectorAll('.chart__milestone-label')].map((el) =>
        (el.textContent || '').trim()
      ),
      emptyNote: [...document.querySelectorAll('.chart__empty-note')].map((el) =>
        (el.textContent || '').trim()
      ),
    }
  })
}

function unique(values) {
  return new Set(values).size === values.length
}

/** Agrupa las tarjetas por fila de la rejilla y compara la altura de sus títulos. */
async function cardTitleRowIssues(page) {
  return page.evaluate(() => {
    const rows = []
    for (const card of document.querySelectorAll('.product-grid [data-card="true"]')) {
      const title = card.querySelector('.card__title')
      if (!title) continue
      const cardTop = card.getBoundingClientRect().top
      const titleTop = Math.round(title.getBoundingClientRect().top * 10) / 10
      let row = rows.find((item) => Math.abs(item.top - cardTop) <= 2)
      if (!row) {
        row = { top: cardTop, titles: [] }
        rows.push(row)
      }
      row.titles.push(titleTop)
    }
    return rows
      .filter((row) => row.titles.length > 1)
      .map((row) => ({
        count: row.titles.length,
        spread: Math.round((Math.max(...row.titles) - Math.min(...row.titles)) * 10) / 10,
        titles: row.titles,
      }))
  })
}

/** Detecta chips de % duplicando el % del PVPR y cualquier mención a "descuento". */
async function pvprTextIssues(page) {
  return page.evaluate(() => {
    const text = document.body.innerText || ''
    const tokens = (value) =>
      (value.match(/[−+\-]?\d+(?:[.,]\d+)?\s*%/g) || []).map((token) =>
        token.replace(/\s+/g, '').replace(/^[−+\-]/, '')
      )
    const duplicates = []
    for (const card of document.querySelectorAll('[data-card="true"]')) {
      const chip = card.querySelector('.chip-delta')
      const note = card.querySelector('.card__price-note')
      if (!chip || !note) continue
      const chipTokens = tokens(chip.textContent || '')
      const noteTokens = tokens(note.textContent || '')
      const shared = chipTokens.filter((token) => noteTokens.includes(token))
      if (shared.length) {
        duplicates.push({
          chip: (chip.textContent || '').trim(),
          note: (note.textContent || '').trim(),
          shared,
        })
      }
    }
    return { duplicates, hasDescuento: /descuento/i.test(text) }
  })
}

/** Auditoría de chips de variación y filas de movimientos. */
async function movementAudit(page) {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll('.movement[data-delta-abs]')].map((el) => ({
      abs: Number(el.getAttribute('data-delta-abs')),
      pct: Number(el.getAttribute('data-delta-pct')),
    }))
    const tiny = rows.filter((row) => Math.abs(row.abs) < 1 || Math.abs(row.pct) < 0.05)
    const chipsWithSinCambios = [...document.querySelectorAll('.chip-delta[data-delta-abs]')]
      .filter((el) => Number(el.getAttribute('data-delta-abs')) !== 0)
      .filter((el) => /Sin cambios/.test(el.textContent || ''))
      .map((el) => (el.textContent || '').trim())
    return { rows, tiny, chipsWithSinCambios }
  })
}

/** El color del sparkline debe coincidir con el chip de su fila/tarjeta. */
async function sparkColorAudit(page) {
  return page.evaluate(() => {
    const mismatches = []
    const containers = [
      ...document.querySelectorAll('.movement'),
      ...document.querySelectorAll('[data-card="true"]'),
    ]
    for (const container of containers) {
      const chip = container.querySelector('.chip-delta')
      const spark = container.querySelector('.sparkline')
      if (!chip || !spark) continue
      const chipColor = getComputedStyle(chip).color
      const sparkColor = getComputedStyle(spark).color
      if (chipColor !== sparkColor) {
        mismatches.push({
          name: (container.querySelector('.movement__name, .card__title')?.textContent || '').trim().slice(0, 40),
          chip: chipColor,
          spark: sparkColor,
        })
      }
    }
    return mismatches
  })
}

/** Rejilla de métricas del detalle: 2 columnas y sin elipsis/desbordes. */
async function metricsAudit(page) {
  return page.evaluate(() => {
    const strip = document.querySelector('.stats-strip')
    if (!strip) return { exists: false, columns: 0, issues: [] }
    const columns = getComputedStyle(strip).gridTemplateColumns.split(' ').filter(Boolean).length
    const issues = []
    for (const cell of strip.querySelectorAll('.stat')) {
      const targets = [
        cell,
        ...cell.querySelectorAll('.stat__key, .stat__value, .stat__note'),
      ]
      for (const el of targets) {
        const style = getComputedStyle(el)
        if (style.textOverflow === 'ellipsis') {
          issues.push({ kind: 'ellipsis', cls: el.className })
        }
        if (el.scrollWidth > el.clientWidth + 1) {
          issues.push({ kind: 'overflow', cls: el.className, scroll: el.scrollWidth, client: el.clientWidth })
        }
      }
    }
    return { exists: true, columns, issues }
  })
}

/** Líneas de PVPR: importe tachado, palabra PVPR sin tachar. */
async function pvprLineAudit(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.pvpr-line')]
      .filter((line) => line.querySelector('.pvpr-line__amount'))
      .map((line) => {
        const label = line.querySelector('.pvpr-line__label')
        const amount = line.querySelector('.pvpr-line__amount')
        return {
          text: (line.textContent || '').trim(),
          labelStrike: label ? getComputedStyle(label).textDecorationLine.includes('line-through') : null,
          amountStrike: amount
            ? getComputedStyle(amount).textDecorationLine.includes('line-through')
            : null,
        }
      })
  )
}

/** Anchura de la zona futura expresada en días equivalentes. */
async function futureZoneDays(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('.chart__svg')
    const rect = document.querySelector('.chart__future')
    if (!svg || !rect) return null
    const left = Number(svg.getAttribute('data-plot-left'))
    const right = Number(svg.getAttribute('data-plot-right'))
    const start = Number(svg.getAttribute('data-domain-start'))
    const end = Number(svg.getAttribute('data-domain-end'))
    const width = Number(rect.getAttribute('width'))
    if (![left, right, start, end, width].every(Number.isFinite)) return null
    if (end <= start || right <= left) return null
    const pxPerDay = (right - left) / (end - start)
    return pxPerDay > 0 ? width / pxPerDay : null
  })
}

/* ------------------------------------------------------------------ */
/* Datasets sintéticos                                                */
/* ------------------------------------------------------------------ */

const SYNTH_ATTRS = {
  cpu: 'AMD Ryzen 5 7600',
  ram: '16 GB DDR5',
  ssd: '1 TB SSD',
  marca: 'Synthetic',
}

function synthProduct(overrides) {
  const base = {
    sku: 'SYN-001',
    name: 'PC Sintético 001 · Ryzen 5 · 16 GB · 1 TB',
    shortName: 'Sintético 001',
    url: 'https://example.com/pc',
    currentPrice: 1000,
    pvpr: 1200,
    discountPvpr: 16.7,
    prevPrice: 1050,
    prevDate: '2026-11-26',
    deltaAbs: -50,
    deltaPct: -4.8,
    previousPrice: 1050,
    recentChangePct: -4.8,
    recentDropPct: 4.8,
    minPriceHistorico: 1000,
    maxPriceHistorico: 1100,
    firstPrice: 1100,
    lastPrice: 1000,
    totalRegistros: 2,
    numDiasHistorial: 2,
    availability: 'En stock',
    availabilityShort: 'En stock',
    attributes: { ...SYNTH_ATTRS },
    cpuFamily: 'Ryzen 5',
    firstSeen: '2026-11-26',
    lastSeen: '2026-11-27',
    isNew: false,
    isDiscontinued: false,
    lastUpdated: '2026-11-27 08:00:41',
    sparkline: [1050, 1000],
  }
  return { ...base, ...overrides, attributes: { ...SYNTH_ATTRS, ...(overrides.attributes || {}) } }
}

/** Tres PCs para comprobar la tabla comparadora y las celdas MEJOR. */
function buildCompareDataset(mode = 'ties') {
  const dates = ['2026-11-20', '2026-11-21', '2026-11-22']
  const rows =
    mode === 'equal'
      ? [
          { sku: 'CMP-EQ-A', name: 'Comparable Igual A', shortName: 'Igual A', prices: [900, 1000, 1000], ram: '32 GB DDR5', ssd: '1 TB SSD', brand: 'Alfa' },
          { sku: 'CMP-EQ-B', name: 'Comparable Igual B', shortName: 'Igual B', prices: [900, 1000, 1000], ram: '32 GB DDR5', ssd: '1 TB SSD', brand: 'Beta' },
          { sku: 'CMP-EQ-C', name: 'Comparable Igual C', shortName: 'Igual C', prices: [900, 1000, 1000], ram: '32 GB DDR5', ssd: '1 TB SSD', brand: 'Gamma' },
        ]
      : [
          { sku: 'CMP-A', name: 'Comparable Alfa 16 GB', shortName: 'Alfa 16 GB', prices: [900, 1000, 1000], ram: '16 GB DDR5', ssd: '1 TB SSD', brand: 'Alfa' },
          { sku: 'CMP-B', name: 'Comparable Beta 32 GB', shortName: 'Beta 32 GB', prices: [900, 1000, 1000], ram: '32 GB DDR5', ssd: '1 TB SSD', brand: 'Beta' },
          { sku: 'CMP-C', name: 'Comparable Gamma 32 GB 2 TB', shortName: 'Gamma 32 GB 2 TB', prices: [900, 1100, 1200], ram: '32 GB DDR5', ssd: '2 TB SSD', brand: 'Gamma' },
        ]

  const products = rows.map((row) => {
    const current = row.prices[row.prices.length - 1]
    const previous = row.prices[row.prices.length - 2]
    const first = row.prices[0]
    const delta = current - previous
    return synthProduct({
      sku: row.sku,
      name: row.name,
      shortName: row.shortName,
      currentPrice: current,
      pvpr: null,
      discountPvpr: null,
      prevPrice: previous,
      prevDate: dates[dates.length - 2],
      deltaAbs: delta,
      deltaPct: previous ? (delta / previous) * 100 : null,
      previousPrice: previous,
      recentChangePct: previous ? (delta / previous) * 100 : null,
      recentDropPct: delta < 0 ? Math.abs((delta / previous) * 100) : null,
      minPriceHistorico: Math.min(...row.prices),
      maxPriceHistorico: Math.max(...row.prices),
      firstPrice: first,
      lastPrice: current,
      totalRegistros: row.prices.length,
      numDiasHistorial: row.prices.length,
      attributes: {
        cpu: `CPU ${row.brand}`,
        ram: row.ram,
        ssd: row.ssd,
        marca: row.brand,
      },
      firstSeen: dates[0],
      lastSeen: dates[dates.length - 1],
      lastUpdated: `${dates[dates.length - 1]} 08:00:41`,
      sparkline: row.prices,
    })
  })

  const history = Object.fromEntries(
    products.map((product, index) => [
      product.sku,
      dates.map((date, dateIndex) => [date, rows[index].prices[dateIndex]]),
    ])
  )
  const meta = {
    generatedAt: `${dates[dates.length - 1]}T08:00:41Z`,
    lastScrape: dates[dates.length - 1],
    lastScrapeTime: '08:00:41',
    scrapes: dates.map((date, index) => ({
      date,
      time: '08:00:41',
      skus: products.length,
      withPrice: products.length,
      median: index === 0 ? 900 : 1000,
      drops: 0,
    })),
    totals: {
      entries: products.length,
      active: products.length,
      discontinued: 0,
      withPrice: products.length,
      withPvpr: 0,
    },
  }
  return { products, history, meta, focus: products[0].sku }
}

function isoDay(offsetFromStart, start = '2026-10-28') {
  const date = new Date(`${start}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offsetFromStart)
  return date.toISOString().slice(0, 10)
}

function buildOneDay(date = '2026-11-27') {
  const prices = [699, 899, 1099, 1299, 1599, 1999]
  const products = prices.map((price, index) =>
    synthProduct({
      sku: `SYN1-${index + 1}`,
      name: `PC Sintético un día ${index + 1}`,
      shortName: `Un día ${index + 1}`,
      currentPrice: price,
      pvpr: Math.round(price * 1.2),
      discountPvpr: 16.7,
      prevPrice: null,
      prevDate: null,
      deltaAbs: null,
      deltaPct: null,
      previousPrice: null,
      recentChangePct: null,
      recentDropPct: null,
      minPriceHistorico: price,
      maxPriceHistorico: price,
      firstPrice: price,
      lastPrice: price,
      totalRegistros: 1,
      numDiasHistorial: 1,
      firstSeen: date,
      lastSeen: date,
      isNew: true,
      lastUpdated: `${date} 08:00:41`,
      sparkline: [price],
    })
  )
  const history = Object.fromEntries(products.map((product) => [product.sku, [[date, product.currentPrice]]]))
  const meta = {
    generatedAt: `${date}T08:00:41Z`,
    lastScrape: date,
    lastScrapeTime: '08:00:41',
    scrapes: [{ date, time: '08:00:41', skus: products.length, withPrice: products.length, median: 1199, drops: 0 }],
    totals: {
      entries: products.length,
      active: products.length,
      discontinued: 0,
      withPrice: products.length,
      withPvpr: products.length,
    },
  }
  return { products, history, meta, focus: products[0].sku }
}

function buildTwoDays() {
  const dates = ['2026-11-26', '2026-11-27']
  const prices = [749, 949, 1149, 1349, 1649, 2049]
  const products = prices.map((price, index) => {
    const previous = price + (index % 2 === 0 ? 40 : 0)
    const delta = price - previous
    const pct = previous ? (delta / previous) * 100 : null
    return synthProduct({
      sku: `SYN2-${index + 1}`,
      name: `PC Sintético dos días ${index + 1}`,
      shortName: `Dos días ${index + 1}`,
      currentPrice: price,
      pvpr: Math.round(price * 1.2),
      prevPrice: previous,
      prevDate: dates[0],
      deltaAbs: delta,
      deltaPct: pct,
      previousPrice: previous,
      recentChangePct: pct,
      recentDropPct: delta < 0 ? Math.abs(pct) : null,
      minPriceHistorico: Math.min(price, previous),
      maxPriceHistorico: Math.max(price, previous),
      firstPrice: previous,
      lastPrice: price,
      totalRegistros: 2,
      numDiasHistorial: 2,
      firstSeen: dates[0],
      lastSeen: dates[1],
      sparkline: [previous, price],
    })
  })
  const history = Object.fromEntries(
    products.map((product) => [
      product.sku,
      [
        [dates[0], product.prevPrice],
        [dates[1], product.currentPrice],
      ],
    ])
  )
  const meta = {
    generatedAt: `${dates[1]}T08:00:41Z`,
    lastScrape: dates[1],
    lastScrapeTime: '08:00:41',
    scrapes: dates.map((date, index) => ({
      date,
      time: '08:00:41',
      skus: products.length,
      withPrice: products.length,
      median: index === 0 ? 1249 : 1219,
      drops: index === 0 ? 0 : 3,
    })),
    totals: {
      entries: products.length,
      active: products.length,
      discontinued: 0,
      withPrice: products.length,
      withPvpr: products.length,
    },
  }
  return { products, history, meta, focus: products[0].sku }
}

function buildFourDays() {
  const dates = ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']
  const series = [
    [1049, 1049, 1029, 1039],
    [899, 899, 879, 889],
    [1499, 1499, 1469, 1489],
  ]
  const products = series.map((values, index) => {
    const current = values[values.length - 1]
    const previous = values[values.length - 2]
    const delta = current - previous
    const pct = previous ? (delta / previous) * 100 : null
    return synthProduct({
      sku: `SYN4-${index + 1}`,
      name: `PC Sintético cuatro días ${index + 1}`,
      shortName: `Cuatro días ${index + 1}`,
      currentPrice: current,
      pvpr: Math.round(Math.max(...values) * 1.15),
      prevPrice: previous,
      prevDate: dates[dates.length - 2],
      deltaAbs: delta,
      deltaPct: pct,
      previousPrice: previous,
      recentChangePct: pct,
      recentDropPct: delta < 0 ? Math.abs(pct) : null,
      minPriceHistorico: Math.min(...values),
      maxPriceHistorico: Math.max(...values),
      firstPrice: values[0],
      lastPrice: current,
      totalRegistros: values.length,
      numDiasHistorial: values.length,
      firstSeen: dates[0],
      lastSeen: dates[dates.length - 1],
      lastUpdated: `${dates[dates.length - 1]} 08:00:41`,
      sparkline: values,
    })
  })
  const history = Object.fromEntries(
    products.map((product, index) => [
      product.sku,
      dates.map((date, day) => [date, series[index][day]]),
    ])
  )
  const meta = {
    generatedAt: `${dates[dates.length - 1]}T08:00:41Z`,
    lastScrape: dates[dates.length - 1],
    lastScrapeTime: '08:00:41',
    scrapes: dates.map((date, index) => ({
      date,
      time: '08:00:41',
      skus: products.length,
      withPrice: products.length,
      median: [1099, 1099, 1079, 1089][index],
      drops: index === 0 ? 0 : index === 2 ? 3 : 0,
    })),
    totals: {
      entries: products.length,
      active: products.length,
      discontinued: 0,
      withPrice: products.length,
      withPvpr: products.length,
    },
  }
  return { products, history, meta, focus: products[0].sku }
}

function buildThirtyDays() {
  const days = 31
  const dates = Array.from({ length: days }, (_, index) => isoDay(index))
  const last = dates[dates.length - 1]
  const products = []
  const history = {}

  for (let index = 0; index < 8; index += 1) {
    const sku = `SYN3-${index + 1}`
    const base = 800 + index * 260
    const series = dates.map((date, dayIndex) => {
      const wobble = Math.round(Math.sin((dayIndex + index) / 3) * 45)
      return [date, base + wobble + Math.round(dayIndex * 1.5)]
    })
    const gap = index === 2
    const discontinued = index === 4
    const isNew = index === 5
    let visible = series
    if (gap) visible = series.filter((_, dayIndex) => dayIndex < 10 || dayIndex > 14)
    if (isNew) visible = series.slice(25)
    if (discontinued) visible = series.slice(0, 24)

    const values = visible.map((entry) => entry[1])
    const current = values[values.length - 1]
    const previous = values.length > 1 ? values[values.length - 2] : null
    const delta = previous !== null ? current - previous : null
    const pct = previous ? (delta / previous) * 100 : null

    products.push(
      synthProduct({
        sku,
        name: `PC Sintético treinta días ${index + 1}`,
        shortName: `Treinta días ${index + 1}`,
        currentPrice: current,
        pvpr: Math.round(Math.max(...values) * 1.15),
        discountPvpr: 12.5,
        prevPrice: previous,
        prevDate: visible.length > 1 ? visible[visible.length - 2][0] : null,
        deltaAbs: delta,
        deltaPct: pct,
        previousPrice: previous,
        recentChangePct: pct,
        recentDropPct: delta !== null && delta < 0 ? Math.abs(pct) : null,
        minPriceHistorico: Math.min(...values),
        maxPriceHistorico: Math.max(...values),
        firstPrice: values[0],
        lastPrice: current,
        totalRegistros: visible.length,
        numDiasHistorial: visible.length,
        firstSeen: visible[0][0],
        lastSeen: visible[visible.length - 1][0],
        isNew,
        isDiscontinued: discontinued,
        lastUpdated: `${visible[visible.length - 1][0]} 08:00:41`,
        sparkline: values.slice(-30),
      })
    )
    history[sku] = visible
  }

  const scrapes = dates.map((date) => {
    const medians = []
    let drops = 0
    let skus = 0
    for (const product of products) {
      const entries = history[product.sku]
      const found = entries.find((entry) => entry[0] === date)
      if (!found) continue
      skus += 1
      medians.push(found[1])
      const position = entries.findIndex((entry) => entry[0] === date)
      if (position > 0 && entries[position][1] < entries[position - 1][1]) drops += 1
    }
    medians.sort((a, b) => a - b)
    const median = medians.length
      ? medians.length % 2
        ? medians[Math.floor(medians.length / 2)]
        : (medians[medians.length / 2 - 1] + medians[medians.length / 2]) / 2
      : null
    return { date, time: '08:00:41', skus, withPrice: skus, median, drops }
  })

  const meta = {
    generatedAt: `${last}T08:00:41Z`,
    lastScrape: last,
    lastScrapeTime: '08:00:41',
    scrapes,
    totals: {
      entries: products.length,
      active: products.filter((product) => !product.isDiscontinued).length,
      discontinued: products.filter((product) => product.isDiscontinued).length,
      withPrice: products.length,
      withPvpr: products.length,
    },
  }

  return {
    products,
    history,
    meta,
    focus: products[2].sku,
    gap: products[2].sku,
    discontinued: products[4].sku,
    fresh: products[5].sku,
  }
}

async function buildSyntheticSite(dataset) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pccom-check-'))
  const target = path.join(temp, 'scrapper-pccom')
  fs.cpSync(dist, target, { recursive: true })
  const dataDir = path.join(target, 'data')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.writeFileSync(path.join(dataDir, 'prices.json'), JSON.stringify(dataset.products))
  fs.writeFileSync(path.join(dataDir, 'history.json'), JSON.stringify(dataset.history))
  fs.writeFileSync(path.join(dataDir, 'meta.json'), JSON.stringify(dataset.meta))
  return temp
}

function buildAnalysisDataset({ dates, count = 60, priceFor }) {
  const products = {}
  const lines = ['fecha,hora,sku,precio,precio_anterior,descuento,disponibilidad']
  for (let index = 0; index < count; index++) {
    const sku = `SYN-${String(index + 1).padStart(3, '0')}`
    products[sku] = {
      name: `PC Sintético ${index + 1} RTX 5070`,
      url: `https://example.com/${sku}`,
    }
    for (const date of dates) {
      const price = priceFor(index, date)
      if (price === null || price === undefined) continue
      const pvpr = Math.round(price * 1.2 * 100) / 100
      lines.push(
        `${date},08:00:00,${sku},${price.toFixed(2)},${pvpr.toFixed(2)},0,En stock`
      )
    }
  }
  return { csv: lines.join('\n'), products }
}

async function buildSyntheticAnalysisSite(dataset) {
  const temp = await buildSyntheticSite(buildOneDay())
  const source = path.join(temp, 'analysis-src')
  fs.mkdirSync(source, { recursive: true })
  fs.writeFileSync(path.join(source, 'history.csv'), dataset.csv)
  fs.writeFileSync(path.join(source, 'products.json'), JSON.stringify(dataset.products))
  execFileSync(process.execPath, [path.join(root, 'scripts', 'build-analysis.mjs')], {
    env: {
      ...process.env,
      DATA_DIR: source,
      OUT_DIR: path.join(temp, 'scrapper-pccom', 'data'),
    },
    stdio: 'pipe',
  })
  return temp
}

/* ------------------------------------------------------------------ */
/* Comprobaciones                                                     */
/* ------------------------------------------------------------------ */

const VIEWPORTS = [
  { width: 390, height: 844, name: '390×844' },
  { width: 768, height: 1024, name: '768×1024' },
  { width: 1024, height: 768, name: '1024×768' },
  { width: 1280, height: 800, name: '1280×800' },
  { width: 1440, height: 900, name: '1440×900' },
  { width: 1920, height: 1080, name: '1920×1080' },
]

const EXPECTED_COLUMNS = { 390: 1, 768: 2, 1024: 2, 1280: 3, 1440: 3, 1920: 3 }

function expectedHeaderHeight(width) {
  return width < 640 ? 56 : 64
}

function expectedContentWidth(width) {
  if (width >= 1280) return 1216
  if (width >= 1024) return width - 64
  if (width >= 640) return width - 48
  return width - 40
}

async function checkCommon(page, label, width, errors) {
  const metrics = await measure(page)
  check(`${label} · sin scroll horizontal`, metrics.scrollWidth <= width + 1, `${metrics.scrollWidth}px`)

  if (metrics.container) {
    const expected = expectedContentWidth(width)
    check(
      `${label} · ancho de contenido ${expected}px`,
      Math.abs(metrics.container.width - expected) <= 1,
      `${metrics.container.width}px`
    )
  } else {
    check(`${label} · contenedor presente`, false)
  }

  if (metrics.header) {
    const expected = expectedHeaderHeight(width)
    check(
      `${label} · header ${expected}px`,
      Math.abs(metrics.header.height - expected) <= 1,
      `${metrics.header.height}px`
    )
    check(`${label} · header sticky`, metrics.headerPosition === 'sticky', metrics.headerPosition || '')
  } else {
    check(`${label} · header presente`, false)
  }

  if (width < 640) {
    check(`${label} · tab bar visible`, Boolean(metrics.tabBar), metrics.tabBar ? `${metrics.tabBar.height}px` : 'ausente')
    if (metrics.tabBar) {
      check(`${label} · tab bar altura 64`, Math.abs(metrics.tabBar.height - 64) <= 1, `${metrics.tabBar.height}px`)
      const touch = await page.evaluate(() => {
        const items = [...document.querySelectorAll('.tab-bar__item')]
        return items.map((el) => {
          const box = el.getBoundingClientRect()
          return {
            text: (el.textContent || '').trim(),
            width: Math.round(box.width),
            height: Math.round(box.height),
          }
        })
      })
      check(
        `${label} · tab bar 4 áreas táctiles ≥44×44`,
        touch.length === 4 &&
          touch.some((item) => item.text === 'Black Friday') &&
          touch.every((item) => item.width >= 44 && item.height >= 44),
        JSON.stringify(touch)
      )
    }
    const navHidden = await page.evaluate(() => {
      const nav = document.querySelector('.site-nav')
      if (!nav) return true
      return getComputedStyle(nav).display === 'none'
    })
    check(`${label} · nav de escritorio oculta`, navHidden)
    const wordmark = await page.evaluate(() => {
      const el = document.querySelector('.wordmark')
      return el ? Math.round(el.getBoundingClientRect().height) : 0
    })
    check(`${label} · wordmark ≥44px`, wordmark >= 44, `${wordmark}px`)
  } else {
    check(`${label} · sin tab bar`, !metrics.tabBar)
    const navVisible = await page.evaluate(() => {
      const nav = document.querySelector('.site-nav')
      return nav ? getComputedStyle(nav).display !== 'none' : false
    })
    check(`${label} · nav de escritorio visible`, navVisible)
    const navTargets = await page.evaluate(() =>
      [...document.querySelectorAll('.site-nav__link')].map((el) => {
        const box = el.getBoundingClientRect()
        return {
          text: (el.textContent || '').trim(),
          width: Math.round(box.width),
          height: Math.round(box.height),
        }
      })
    )
    check(
      `${label} · nav 4 enlaces ≥44×44`,
      navTargets.length === 4 &&
        navTargets.some((item) => item.text === 'Black Friday') &&
        navTargets.every((item) => item.width >= 44 && item.height >= 44),
      JSON.stringify(navTargets)
    )
  }

  const fonts = metrics.fonts
  check(`${label} · fuente Geist cargada`, fonts.geist)
  check(`${label} · fuente Geist Mono cargada`, fonts.geistMono)
  check(`${label} · fuente Instrument Serif cargada`, fonts.instrument)

  const fontProblems = await fontIssues(page)
  check(
    `${label} · tipografía mínima 11px`,
    fontProblems.length === 0,
    fontProblems.length ? JSON.stringify(fontProblems.slice(0, 3)) : ''
  )

  const overflow = await overflowIssues(page)
  check(
    `${label} · sin desbordamientos inesperados`,
    overflow.length === 0,
    overflow.length ? JSON.stringify(overflow.slice(0, 3)) : ''
  )

  const contrast = await contrastIssues(page)
  check(
    `${label} · contraste ≥4.5`,
    contrast.length === 0,
    contrast.length ? JSON.stringify(contrast.slice(0, 3)) : ''
  )

  check(`${label} · sin errores de consola`, errors.length === 0, errors.slice(0, 2).join(' | '))
}

function checkChart(label, chart, { expectFuture = null, expectGap = false } = {}) {
  check(`${label} · gráfica presente`, chart.hasChart)
  if (!chart.hasChart) return
  check(
    `${label} · eje Y entre 4 y 6 ticks`,
    chart.y.length >= 4 && chart.y.length <= 6,
    `${chart.y.length}`
  )
  check(
    `${label} · eje Y sin duplicados`,
    unique(chart.y.map((tick) => tick.text)),
    chart.y.map((tick) => tick.text).join(' · ')
  )
  check(
    `${label} · eje Y mono 11`,
    chart.y.every((tick) => tick.size >= 11),
    chart.y.map((tick) => tick.size).join(',')
  )
  check(
    `${label} · eje X entre 2 y 7 ticks`,
    chart.x.length >= 2 && chart.x.length <= 7,
    `${chart.x.length}`
  )
  check(
    `${label} · eje X sin duplicados`,
    unique(chart.x.map((tick) => tick.text)),
    chart.x.map((tick) => tick.text).join(' · ')
  )
  check(
    `${label} · eje X mono 11`,
    chart.x.every((tick) => tick.size >= 11),
    chart.x.map((tick) => tick.size).join(',')
  )
  if (expectFuture !== null) {
    check(`${label} · zona futura ${expectFuture ? 'presente' : 'ausente'}`, chart.future === expectFuture)
  }
  if (expectGap) {
    check(`${label} · tramo discontinuo`, chart.gaps >= 1, `${chart.gaps}`)
  }
}

async function checkCompareRoutes(page, base, skus, width, label, errors) {
  const expectedRows = [
    'Precio actual',
    'Diferencia con el más barato',
    'Mínimo histórico',
    'Procesador',
    'Memoria RAM',
    'Almacenamiento',
    'Marca',
    'Disponibilidad',
    'Primera observación',
  ]

  for (const count of [2, 3, 4]) {
    errors.length = 0
    await go(page, `${base}#/comparar?skus=${skus.slice(0, count).join(',')}`, '.compare-head')
    await page.waitForTimeout(350)
    await checkCommon(page, `Comparador ${count} PCs ${label}`, width, errors)

    const audit = await page.evaluate(() => {
      const scroll = document.querySelector('.compare-scroll')
      const headGrid = document.querySelector('.compare-grid--head')
      const tableGrid = document.querySelector('.compare-grid--table')
      const cards = [...document.querySelectorAll('.compare-head-card')]
      const scrollBox = scroll ? scroll.getBoundingClientRect() : null
      const visible = cards.map((card) => {
        if (!scrollBox) return 0
        const box = card.getBoundingClientRect()
        return Math.round(
          Math.min(box.right, scrollBox.right) - Math.max(box.left, scrollBox.left)
        )
      })
      const columnCount = (el) =>
        el
          ? getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length
          : 0
      const chart = document.querySelector('.compare-chart')
      const panel = document.querySelector('.compare-chart-panel')
      const labelEl = document.querySelector('.compare-row-label')
      const text = (selector) =>
        (document.querySelector(selector)?.textContent || '').replace(/\s+/g, ' ').trim()
      return {
        title: document.title,
        h1: text('.compare-head h1'),
        lead: text('.compare-head__lead'),
        actions: [...document.querySelectorAll('.compare-head__actions .btn')].map((el) =>
          (el.textContent || '').replace(/\s+/g, ' ').trim()
        ),
        cards: cards.length,
        headColumns: columnCount(headGrid),
        tableColumns: columnCount(tableGrid),
        rows: [...document.querySelectorAll('.compare-row-label')].map((el) =>
          (el.textContent || '').replace(/\s+/g, ' ').trim()
        ),
        chartHeight: chart ? Math.round(chart.getBoundingClientRect().height) : 0,
        panelPosition: panel ? getComputedStyle(panel).position : '',
        labelPosition: labelEl ? getComputedStyle(labelEl).position : '',
        series: document.querySelectorAll('[data-series-id]').length,
        ticks: [...document.querySelectorAll('.chart__axis-text[data-axis="y"]')].map((el) =>
          (el.textContent || '').trim()
        ),
        best: document.querySelectorAll('.compare-cell[data-best="true"]').length,
        figmaLinks: [...document.querySelectorAll('.compare-head-card__link')].map((el) =>
          (el.textContent || '').trim()
        ),
        docScroll: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        scrollWidth: scroll ? scroll.scrollWidth : 0,
        clientWidth: scroll ? scroll.clientWidth : 0,
        visible,
        footnote: text('.compare-footnote'),
      }
    })

    check(
      `Comparador ${count} ${label} · título y cabecera`,
      audit.title === 'Comparador · tracker/5070' &&
        audit.h1 === 'Comparador' &&
        audit.lead === 'Hasta 4 PCs lado a lado. Lo mejor de cada fila se marca en azul.' &&
        audit.actions.includes('Copiar enlace') &&
        audit.actions.includes('Añadir otro PC'),
      `${audit.title} · ${audit.h1} · ${audit.actions.join(' | ')}`
    )
    check(
      `Comparador ${count} ${label} · ${count} columnas y ${count} fichas`,
      audit.cards === count &&
        audit.headColumns === count + 1 &&
        audit.tableColumns === count + 1,
      `${audit.cards} fichas · ${audit.headColumns}/${audit.tableColumns} columnas`
    )
    check(
      `Comparador ${count} ${label} · 10 filas de comparación`,
      audit.rows.length === 10 &&
        expectedRows.every((row) => audit.rows.includes(row)) &&
        audit.rows.some((row) => /^Cambio desde el /.test(row)),
      audit.rows.join(' | ')
    )
    check(
      `Comparador ${count} ${label} · gráfica de ${count} series con ticks únicos`,
      audit.series === count && audit.ticks.length >= 4 && unique(audit.ticks),
      `${audit.series} series · ${audit.ticks.join(' · ')}`
    )
    check(
      `Comparador ${count} ${label} · altura ${width < 640 ? 260 : 360}px`,
      audit.chartHeight === (width < 640 ? 260 : 360),
      `${audit.chartHeight}px`
    )
    check(
      `Comparador ${count} ${label} · etiquetas y gráfica sticky`,
      audit.labelPosition === 'sticky' && audit.panelPosition === 'sticky',
      `${audit.labelPosition} / ${audit.panelPosition}`
    )
    check(
      `Comparador ${count} ${label} · sin scroll horizontal de página`,
      audit.docScroll <= audit.innerWidth + 1,
      `${audit.docScroll} ≤ ${audit.innerWidth}`
    )
    check(
      `Comparador ${count} ${label} · "Ver ficha" en cada columna`,
      audit.figmaLinks.length === count && audit.figmaLinks.every((text) => text === 'Ver ficha'),
      audit.figmaLinks.join(' | ')
    )
    check(
      `Comparador ${count} ${label} · nota de "Mejor"`,
      audit.footnote === '«Mejor» compara cada fila por separado; no es una puntuación global.',
      audit.footnote
    )

    if (width < 640) {
      const sticky = await page.evaluate(() => {
        const scroll = document.querySelector('.compare-scroll')
        scroll.scrollLeft = 100
        const box = scroll.getBoundingClientRect()
        const labelBox = document.querySelector('.compare-row-label').getBoundingClientRect()
        const panelBox = document.querySelector('.compare-chart-panel').getBoundingClientRect()
        return {
          labelLeft: Math.round(labelBox.left - box.left),
          panelLeft: Math.round(panelBox.left - box.left),
          scrollLeft: scroll.scrollLeft,
          maxScroll: scroll.scrollWidth - scroll.clientWidth,
        }
      })
      check(
        `Comparador ${count} ${label} · etiquetas y gráfica fijas al hacer scroll`,
        sticky.scrollLeft >= Math.min(100, sticky.maxScroll) - 1 &&
          sticky.labelLeft <= 1 &&
          sticky.panelLeft <= 1,
        JSON.stringify(sticky)
      )
      check(
        `Comparador ${count} ${label} · segunda columna asoma ≥40px`,
        audit.scrollWidth > audit.clientWidth && audit.visible[1] >= 40,
        `${audit.visible[1]}px de la segunda columna`
      )
    }

    check(
      `Comparador ${count} ${label} · sin errores de consola`,
      errors.length === 0,
      errors.slice(0, 2).join(' | ')
    )
  }
}

function verdictPhrase(label) {
  if (label === 'Bajada generalizada') return /rebaja fue generalizada/
  if (label === 'Bajada moderada') return /rebaja existió, pero fue moderada/
  if (label === 'Los precios subieron') return /Los precios no bajaron/
  if (label === 'Sin cambios apreciables') return /No hay una rebaja generalizada/
  return /No hay una base suficiente/
}

async function checkRealData(browser, base) {
  const prices = JSON.parse(fs.readFileSync(path.join(dist, 'data', 'prices.json'), 'utf8'))
  const history = JSON.parse(fs.readFileSync(path.join(dist, 'data', 'history.json'), 'utf8'))
  const analysis = JSON.parse(fs.readFileSync(path.join(dist, 'data', 'analysis.json'), 'utf8'))
  const withSeries = prices.find(
    (product) => !product.isDiscontinued && Array.isArray(history[product.sku]) && history[product.sku].length >= 2
  )
  const sku = withSeries ? withSeries.sku : prices[0].sku
  const withCompareSeries = prices.filter(
    (product) =>
      !product.isDiscontinued &&
      Array.isArray(history[product.sku]) &&
      history[product.sku].length >= 2
  )
  const compareSkus = (withCompareSeries.length >= 4 ? withCompareSeries : prices)
    .slice(0, 4)
    .map((product) => product.sku)
  const significantDrops = prices.filter(
    (product) =>
      !product.isDiscontinued &&
      product.deltaAbs !== null &&
      product.deltaPct !== null &&
      Math.abs(product.deltaAbs) >= 1 &&
      Math.abs(product.deltaPct) >= 0.05 &&
      product.deltaAbs < 0
  ).length
  const expectedDefaultSort =
    significantDrops >= 5 ? 'Mayor bajada reciente' : 'Precio: menor a mayor'

  for (const viewport of VIEWPORTS) {
    section(`Datos reales · ${viewport.name}`)
    const { context, page, errors } = await newPage(browser, viewport)
    const width = viewport.width

    // Home
    errors.length = 0
    await go(page, base, '.hero')
    await checkCommon(page, `Home ${viewport.name}`, width, errors)
    const homeChart = await chartMetrics(page)
    checkChart(`Home ${viewport.name}`, homeChart, { expectFuture: true })
    check(
      `Home ${viewport.name} · h1 Instrument Serif`,
      /Instrument Serif/.test((await measure(page)).fonts.h1 || ''),
      (await measure(page)).fonts.h1 || ''
    )
    const homePvpr = await pvprTextIssues(page)
    check(`Home ${viewport.name} · sin menciones a "descuento"`, !homePvpr.hasDescuento)

    const homeMovements = await movementAudit(page)
    check(
      `Home ${viewport.name} · movimientos con |Δ| ≥ 1 € y |Δ%| ≥ 0,05 %`,
      homeMovements.tiny.length === 0,
      JSON.stringify(homeMovements.tiny.slice(0, 3))
    )
    check(
      `Home ${viewport.name} · ningún chip con Δ ≠ 0 dice "Sin cambios"`,
      homeMovements.chipsWithSinCambios.length === 0,
      homeMovements.chipsWithSinCambios.slice(0, 3).join(' | ')
    )
    const homeSpark = await sparkColorAudit(page)
    check(
      `Home ${viewport.name} · sparkline coincide con el chip`,
      homeSpark.length === 0,
      JSON.stringify(homeSpark.slice(0, 3))
    )
    const homeFuture = await futureZoneDays(page)
    check(
      `Home ${viewport.name} · zona futura ≤ 7,1 días`,
      homeFuture !== null && homeFuture <= 7.1,
      homeFuture === null ? 'sin zona futura' : `${homeFuture.toFixed(2)} días`
    )
    const homeRanges = await page.evaluate(() =>
      [...document.querySelectorAll('.range-row__pct')]
        .map((el) => (el.textContent || '').trim())
        .filter((text) => /Sin cambios/.test(text))
    )
    check(
      `Home ${viewport.name} · rangos sin "Sin cambios"`,
      homeRanges.length === 0,
      homeRanges.slice(0, 3).join(' | ')
    )

    const rangeOverlap = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.range-row')]
      let overlaps = 0
      for (const row of rows) {
        const tag = row.querySelector('.range-row__tag')
        const bar = row.querySelector('.range-row__bar')
        if (!tag || !bar) continue
        const a = tag.getBoundingClientRect()
        const b = bar.getBoundingClientRect()
        const intersects = !(
          a.right <= b.left ||
          a.left >= b.right ||
          a.bottom <= b.top ||
          a.top >= b.bottom
        )
        if (intersects) overlaps += 1
      }
      return { rows: rows.length, overlaps }
    })
    check(
      `Home ${viewport.name} · badge MEDIANA sin solapar la barra`,
      rangeOverlap.rows > 0 && rangeOverlap.overlaps === 0,
      JSON.stringify(rangeOverlap)
    )

    if (width < 640) {
      const movementsLayout = await page.evaluate(() => {
        const seg = document.querySelector('.movements__head .segmented')
        const options = [...document.querySelectorAll('.movements__head .segmented__option')]
        const style = seg ? getComputedStyle(seg) : null
        const segRect = seg ? seg.getBoundingClientRect() : null
        const clipped = segRect
          ? options.filter((el) => {
              const rect = el.getBoundingClientRect()
              return rect.right > segRect.right + 1 || rect.left < segRect.left - 1
            }).length
          : options.length
        const names = [...document.querySelectorAll('.movement__name')]
        const multiLine = names.filter((el) => {
          const line = Number.parseFloat(getComputedStyle(el).lineHeight) || 20
          return el.getBoundingClientRect().height > line * 2 * 1.15 + 1
        }).length
        const hint = document.querySelector('.movements__hint')
        return {
          scroll: seg ? seg.scrollWidth : 0,
          client: seg ? seg.clientWidth : 0,
          overflowX: style ? style.overflowX : '',
          clipped,
          multiLine,
          names: names.length,
          hintTop: hint ? Math.round(hint.getBoundingClientRect().top) : 0,
          segBottom: segRect ? Math.round(segRect.bottom) : 0,
        }
      })
      check(
        `Home ${viewport.name} · pestañas de Movimientos sin recortes`,
        (movementsLayout.scroll <= movementsLayout.client + 1 ||
          movementsLayout.overflowX === 'auto' ||
          movementsLayout.overflowX === 'scroll') &&
          movementsLayout.clipped === 0,
        JSON.stringify(movementsLayout)
      )
      check(
        `Home ${viewport.name} · nombres de movimiento máx. 2 líneas`,
        movementsLayout.names > 0 && movementsLayout.multiLine === 0,
        `${movementsLayout.multiLine}/${movementsLayout.names}`
      )
      check(
        `Home ${viewport.name} · "vs" debajo de las pestañas`,
        movementsLayout.hintTop >= movementsLayout.segBottom + 6,
        `${movementsLayout.hintTop} ≥ ${movementsLayout.segBottom}+6`
      )

      await page.evaluate(() =>
        window.scrollTo(0, document.documentElement.scrollHeight)
      )
      await page.waitForTimeout(400)
      const bottomGap = await page.evaluate(() => {
        const footer = document.querySelector('.site-footer')
        const tab = document.querySelector('.tab-bar')
        if (!footer || !tab) return null
        const inner = document.querySelector('.site-footer__inner')
        const last = inner ? [...inner.children].pop() : null
        const f = footer.getBoundingClientRect()
        const t = tab.getBoundingClientRect()
        const l = last ? last.getBoundingClientRect() : null
        return {
          footer: Math.round((t.top - f.bottom) * 10) / 10,
          last: l ? Math.round((t.top - l.bottom) * 10) / 10 : null,
        }
      })
      check(
        `Home ${viewport.name} · hueco inferior sobre la tab bar ≥16px`,
        bottomGap !== null && bottomGap.footer >= 15.5 && (bottomGap.last === null || bottomGap.last >= 15.5),
        bottomGap ? JSON.stringify(bottomGap) : 'sin footer'
      )
    }

    // Black Friday
    errors.length = 0
    await go(page, `${base}#/black-friday`, '.bf-hero')
    await page.waitForTimeout(700)
    await checkCommon(page, `Black Friday ${viewport.name}`, width, errors)
    const bfSummary = analysis.summary
    const bfScrape = analysis.scrapes.find((scrape) => scrape.date === bfSummary.bfDate) || null
    const bfPage = await page.evaluate(() => {
      const text = (selector) =>
        (document.querySelector(selector)?.textContent || '').replace(/\s+/g, ' ').trim()
      const index = document.querySelector('.bf-hero__index')
      const cheaper = document.querySelector('.bf-hero__splits > div:nth-child(1) strong')
      const expensive = document.querySelector('.bf-hero__splits > div:nth-child(2) strong')
      return {
        title: document.title,
        verdictChip: text('.bf-verdict'),
        verdictAttr:
          document.querySelector('.bf-hero__lead')?.getAttribute('data-verdict') || '',
        lead: text('.bf-hero__lead'),
        indexAttr: index?.getAttribute('data-bf-index') ?? null,
        indexText: text('.bf-hero__index'),
        cheaperAttr: cheaper?.getAttribute('data-bf-cheaper') ?? null,
        cheaperText: text('.bf-hero__splits > div:nth-child(1) strong'),
        expensiveAttr: expensive?.getAttribute('data-bf-expensive') ?? null,
        expensiveText: text('.bf-hero__splits > div:nth-child(2) strong'),
        basketAttr: document.querySelector('.bf-hero__meta')?.getAttribute('data-bf-basket') ?? null,
        meta: text('.bf-hero__meta'),
        bands: [...document.querySelectorAll('.chart__band-label')].map((el) =>
          (el.textContent || '').trim()
        ),
        refs: [...document.querySelectorAll('.chart__ref-label')].map((el) =>
          (el.textContent || '').trim()
        ),
      }
    })
    check(
      `Black Friday ${viewport.name} · título exacto`,
      bfPage.title === '¿Fue real el Black Friday? · tracker/5070',
      bfPage.title
    )
    check(
      `Black Friday ${viewport.name} · veredicto de analysis.json`,
      bfPage.verdictAttr === bfSummary.verdict.label &&
        bfPage.verdictChip === bfSummary.verdict.label &&
        verdictPhrase(bfSummary.verdict.label).test(bfPage.lead),
      `${bfPage.verdictChip} · ${bfPage.lead}`
    )
    check(
      `Black Friday ${viewport.name} · cifras del héroe derivadas de analysis.json`,
      Number(bfPage.indexAttr) === bfSummary.indexBf &&
        Number(bfPage.cheaperAttr) === (bfScrape ? bfScrape.cheaperPct : 0) &&
        Number(bfPage.expensiveAttr) === (bfScrape ? bfScrape.expensivePct : 0) &&
        Number(bfPage.basketAttr) === bfSummary.verdict.basket &&
        bfPage.meta.includes(String(bfSummary.verdict.basket)),
      JSON.stringify({
        index: bfPage.indexAttr,
        cheaper: bfPage.cheaperAttr,
        expensive: bfPage.expensiveAttr,
        basket: bfPage.basketAttr,
      })
    )
    const bfChart = await chartMetrics(page)
    const bfIndexTicks = await page.evaluate(() => {
      const chart = document.querySelector('.chart')
      if (!chart) return []
      return [...chart.querySelectorAll('.chart__axis-text[data-axis="y"]')].map((el) =>
        (el.textContent || '').trim()
      )
    })
    check(
      `Black Friday ${viewport.name} · índice ≥4 ticks únicos`,
      bfChart.hasChart &&
        bfIndexTicks.length >= 4 &&
        unique(bfIndexTicks) &&
        bfIndexTicks.includes('100'),
      bfIndexTicks.join(' · ')
    )
    check(
      `Black Friday ${viewport.name} · banda de campaña y referencia 100`,
      bfPage.bands.includes('BLACK FRIDAY → CYBER MONDAY') &&
        bfPage.refs.some((label) => /Precio del/.test(label)),
      JSON.stringify({ bands: bfPage.bands, refs: bfPage.refs })
    )

    // Catálogo
    errors.length = 0
    await go(page, `${base}#/catalogo`, '.catalog-layout')
    const catalog = await measure(page)
    await checkCommon(page, `Catálogo ${viewport.name}`, width, errors)
    const expectedColumns = EXPECTED_COLUMNS[width]
    check(
      `Catálogo ${viewport.name} · ${expectedColumns} columnas`,
      catalog.columns === expectedColumns,
      `${catalog.columns}`
    )
    if (width >= 1024) {
      check(`Catálogo ${viewport.name} · filtros visibles`, Boolean(catalog.filters))
    } else {
      check(`Catálogo ${viewport.name} · filtros ocultos`, !catalog.filters)
    }
    if (width === 1440) {
      check(
        'Catálogo 1440 · tarjeta 288±2px',
        catalog.card !== null && Math.abs(catalog.card.width - 288) <= 2,
        catalog.card ? `${catalog.card.width}px` : 'sin tarjeta'
      )
    }
    if (catalog.card && width >= 640) {
      check(`Catálogo ${viewport.name} · tarjeta ≥260px`, catalog.card.width >= 260, `${catalog.card.width}px`)
    }
    const titleRows = await cardTitleRowIssues(page)
    check(
      `Catálogo ${viewport.name} · títulos alineados por fila`,
      titleRows.every((row) => row.spread <= 1),
      JSON.stringify(titleRows.slice(0, 2))
    )
    const catalogPvpr = await pvprTextIssues(page)
    check(
      `Catálogo ${viewport.name} · sin chip de PVPR duplicado`,
      catalogPvpr.duplicates.length === 0,
      JSON.stringify(catalogPvpr.duplicates.slice(0, 2))
    )
    check(
      `Catálogo ${viewport.name} · sin menciones a "descuento"`,
      !catalogPvpr.hasDescuento
    )
    const catalogMovement = await movementAudit(page)
    check(
      `Catálogo ${viewport.name} · ningún chip con Δ ≠ 0 dice "Sin cambios"`,
      catalogMovement.chipsWithSinCambios.length === 0,
      catalogMovement.chipsWithSinCambios.slice(0, 3).join(' | ')
    )
    const catalogSpark = await sparkColorAudit(page)
    check(
      `Catálogo ${viewport.name} · sparkline coincide con el chip`,
      catalogSpark.length === 0,
      JSON.stringify(catalogSpark.slice(0, 3))
    )
    const catalogExtras = await page.evaluate(() => ({
      clearAll: [...document.querySelectorAll('.active-filter')].some((el) =>
        /Limpiar todo/.test(el.textContent || '')
      ),
      sort: (document.querySelector('.sort-btn__value')?.textContent || '').trim(),
      pvprLines: [...document.querySelectorAll('.pvpr-line')].filter((el) =>
        el.querySelector('.pvpr-line__amount')
      ).length,
    }))
    check(`Catálogo ${viewport.name} · sin chip "Limpiar todo"`, !catalogExtras.clearAll)
    check(
      `Catálogo ${viewport.name} · orden por defecto con umbral`,
      catalogExtras.sort === expectedDefaultSort,
      `${catalogExtras.sort} (${significantDrops} bajadas significativas)`
    )

    // Comparador
    await checkCompareRoutes(page, base, compareSkus, width, viewport.name, errors)

    // Producto
    errors.length = 0
    await go(page, `${base}#/product/${encodeURIComponent(sku)}`, '.product-head')
    await checkCommon(page, `Producto ${viewport.name}`, width, errors)
    const productChart = await chartMetrics(page)
    checkChart(`Producto ${viewport.name}`, productChart, { expectFuture: true })
    const productFont = await page.evaluate(() => {
      const el = document.querySelector('.product-head h1')
      return el ? getComputedStyle(el).fontFamily : ''
    })
    check(`Producto ${viewport.name} · h1 Geist`, /Geist/.test(productFont), productFont)
    const productPvpr = await pvprTextIssues(page)
    check(
      `Producto ${viewport.name} · sin menciones a "descuento"`,
      !productPvpr.hasDescuento
    )
    const metrics = await metricsAudit(page)
    if (width === 1440) {
      check('Producto 1440 · métricas en 2 columnas', metrics.exists && metrics.columns === 2, `${metrics.columns}`)
    }
    check(
      `Producto ${viewport.name} · métricas sin elipsis ni desbordes`,
      metrics.exists && metrics.issues.length === 0,
      JSON.stringify(metrics.issues.slice(0, 3))
    )
    const pvprLines = await pvprLineAudit(page)
    check(
      `Producto ${viewport.name} · PvprLine con importe tachado y PVPR sin tachar`,
      pvprLines.length > 0 && pvprLines.every((line) => line.amountStrike && line.labelStrike === false),
      JSON.stringify(pvprLines.slice(0, 2))
    )
    const similar = await page.evaluate(() => {
      const heads = [...document.querySelectorAll('.detail-section h3')].map((el) => (el.textContent || '').trim())
      const section = [...document.querySelectorAll('.detail-section')].find((el) =>
        /PCs parecidos/.test(el.querySelector('h3')?.textContent || '')
      )
      return {
        heading: heads.some((text) => /PCs parecidos/.test(text)),
        cards: section ? section.querySelectorAll('[data-card="true"]').length : 0,
      }
    })
    check(
      `Producto ${viewport.name} · PCs parecidos con dataset real`,
      similar.heading && similar.cards > 0,
      `${similar.cards} tarjetas`
    )
    const productSpark = await sparkColorAudit(page)
    check(
      `Producto ${viewport.name} · sparkline coincide con el chip`,
      productSpark.length === 0,
      JSON.stringify(productSpark.slice(0, 3))
    )
    const productMovement = await movementAudit(page)
    check(
      `Producto ${viewport.name} · ningún chip con Δ ≠ 0 dice "Sin cambios"`,
      productMovement.chipsWithSinCambios.length === 0,
      productMovement.chipsWithSinCambios.slice(0, 3).join(' | ')
    )
    if (width === 1440) {
      const productFuture = await futureZoneDays(page)
      check(
        'Producto 1440 · zona futura ≤ 7,1 días',
        productFuture !== null && productFuture <= 7.1,
        productFuture === null ? 'sin zona futura' : `${productFuture.toFixed(2)} días`
      )
    }
    const noteStyle = await page.evaluate(() => {
      const note = document.querySelector('.history-note')
      if (!note) return null
      const style = getComputedStyle(note)
      return {
        size: Number.parseFloat(style.fontSize),
        line: Number.parseFloat(style.lineHeight),
        margin: Number.parseFloat(style.marginTop),
        max: Number.parseFloat(style.maxWidth),
      }
    })
    check(
      `Producto ${viewport.name} · nota de precio 13/20, margen 16 y ancho 720`,
      noteStyle !== null &&
        Math.abs(noteStyle.size - 13) <= 0.5 &&
        Math.abs(noteStyle.line - 20) <= 0.5 &&
        Math.abs(noteStyle.margin - 16) <= 0.5 &&
        Math.abs(noteStyle.max - 720) <= 1,
      noteStyle ? JSON.stringify(noteStyle) : 'ausente'
    )

    // Historial: lista sin cabecera en móvil, tabla de 5 columnas desde 640.
    const historyAudit = await page.evaluate(() => {
      const section = [...document.querySelectorAll('.detail-section')].find((el) =>
        /Historial/.test(el.querySelector('h3')?.textContent || '')
      )
      if (!section) return { exists: false }
      const list = section.querySelector('.history-list')
      const table = section.querySelector('.history-table')
      const wrap = section.querySelector('.history-table-wrap')
      const dates = list ? [...list.querySelectorAll('.history-list__date')] : []
      const multiLineDates = dates.filter((el) => {
        const line = Number.parseFloat(getComputedStyle(el).lineHeight) || 20
        return el.getBoundingClientRect().height > line * 1.3
      }).length
      const more = list
        ? [...list.querySelectorAll('button')].find((el) => /^Ver todo \(\d+\)$/.test((el.textContent || '').trim()))
        : null
      const header = section.querySelector('.detail-section__head .mono-label')
      return {
        exists: true,
        hasList: Boolean(list),
        hasTable: Boolean(table),
        ths: section.querySelectorAll('th').length,
        rows: list ? list.querySelectorAll('.history-list__row').length : 0,
        dates: dates.length,
        multiLineDates,
        moreLabel: more ? (more.textContent || '').trim() : '',
        moreMd: more ? more.classList.contains('btn--md') : false,
        total: Number.parseInt((header?.textContent || '').replace(/\D+/g, ''), 10) || 0,
        scroll: wrap ? wrap.scrollWidth > wrap.clientWidth + 1 : false,
        listScroll: list ? list.scrollWidth > list.clientWidth + 1 : false,
      }
    })
    if (width < 640) {
      check(
        `Historial ${viewport.name} · lista sin cabecera`,
        historyAudit.hasList && !historyAudit.hasTable && historyAudit.ths === 0,
        JSON.stringify({ list: historyAudit.hasList, table: historyAudit.hasTable, ths: historyAudit.ths })
      )
      check(
        `Historial ${viewport.name} · sin scroll horizontal`,
        historyAudit.exists && !historyAudit.scroll && !historyAudit.listScroll
      )
      check(
        `Historial ${viewport.name} · fechas en una línea`,
        historyAudit.dates > 0 && historyAudit.multiLineDates === 0,
        `${historyAudit.multiLineDates}/${historyAudit.dates}`
      )
      check(
        `Historial ${viewport.name} · 10 filas y "Ver todo"`,
        historyAudit.rows === Math.min(10, historyAudit.total) &&
          (historyAudit.total > 10
            ? historyAudit.moreMd && /^Ver todo \(\d+\)$/.test(historyAudit.moreLabel)
            : !historyAudit.moreLabel),
        `${historyAudit.rows} filas · ${historyAudit.total} registros · ${historyAudit.moreLabel || 'sin botón'}`
      )
    } else {
      check(
        `Historial ${viewport.name} · tabla con 5 <th>`,
        historyAudit.hasTable && historyAudit.ths === 5,
        `${historyAudit.ths}`
      )
    }

    const touchAction = await page.evaluate(() => {
      const svg = document.querySelector('.chart__svg')
      return svg ? getComputedStyle(svg).touchAction : null
    })
    check(
      `Gráfica ${viewport.name} · touch-action pan-y`,
      touchAction === 'pan-y',
      touchAction || 'sin svg'
    )

    // Favoritos vacío
    errors.length = 0
    await go(page, `${base}#/favoritos`, '.favorites-head')
    await checkCommon(page, `Favoritos ${viewport.name}`, width, errors)
    const empty = await page.evaluate(() => Boolean(document.querySelector('.empty h1')))
    check(`Favoritos ${viewport.name} · estado vacío`, empty)

    // Ruta heredada #/listado
    errors.length = 0
    await go(page, `${base}#/listado`, '.catalog-layout')
    check(`Ruta heredada ${viewport.name} · #/listado abre catálogo`, errors.length === 0, errors[0] || '')

    await context.close()
  }

  // Interacciones de escritorio
  section('Interacciones · 1440×900')
  {
    const { context, page, errors } = await newPage(browser, { width: 1440, height: 900 })
    await go(page, `${base}#/catalogo`, '.catalog-layout')

    const firstBefore = await page.locator('[data-card="true"] .card__title a').first().textContent()
    await page.locator('.sort-btn').click()
    check('Ordenar · menú se abre', await page.locator('.sort-menu').isVisible())
    await page.locator('.sort-menu__item', { hasText: 'Precio: mayor a menor' }).click()
    await page.waitForTimeout(120)
    check('Ordenar · menú se cierra', !(await page.locator('.sort-menu').isVisible()))
    const firstAfter = await page.locator('[data-card="true"] .card__title a').first().textContent()
    check('Ordenar · cambia el orden', firstBefore !== firstAfter, `${firstBefore} → ${firstAfter}`)

    const info = await page.locator('.pagination__info').textContent()
    check('Paginación · página 1 empieza en 1', (info || '').trim().startsWith('1'), (info || '').trim())
    await page.locator('.page-btn', { hasText: '2' }).first().click()
    await page.waitForTimeout(150)
    const info2 = await page.locator('.pagination__info').textContent()
    check('Paginación · página 2 empieza en 49', (info2 || '').trim().startsWith('49'), (info2 || '').trim())

    // Favoritos
    await page.locator('.card__fav').first().click()
    await page.waitForTimeout(120)
    const navCount = await page.locator('.site-nav__count').textContent().catch(() => null)
    check('Favoritos · contador en nav', navCount === '1', navCount || 'sin contador')
    await page.goto(`${base}#/favoritos`, { waitUntil: 'load' })
    await page.waitForSelector('.favorites-head')
    check('Favoritos · tarjeta guardada visible', (await page.locator('[data-card="true"]').count()) === 1)
    await page.evaluate(() => localStorage.clear())

    // Restauración de scroll al volver del producto
    await page.goto(`${base}#/catalogo`, { waitUntil: 'load' })
    await page.waitForSelector('.catalog-layout')
    const point = await page.evaluate(() => {
      window.scrollTo(0, 900)
      const links = [...document.querySelectorAll('[data-card="true"] .card__title a')]
      const target = links.find((el) => {
        const box = el.getBoundingClientRect()
        return box.top > 120 && box.bottom < window.innerHeight - 120
      })
      if (!target) return null
      const box = target.getBoundingClientRect()
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    })
    await page.waitForTimeout(250)
    const scrolled = await page.evaluate(() => window.scrollY)
    if (point) await page.mouse.click(point.x, point.y)
    else await page.locator('[data-card="true"] .card__title a').first().click()
    await page.waitForSelector('.product-head')
    await page.locator('.back-link').click()
    await page.waitForSelector('.catalog-layout')
    await page.waitForTimeout(500)
    const restored = await page.evaluate(() => window.scrollY)
    check(
      'Volver del producto · restaura el scroll',
      Math.abs(restored - scrolled) <= 80,
      `${scrolled} → ${restored}`
    )

    // ?sku= heredado
    await page.goto(`${base}#/product?sku=${encodeURIComponent(sku)}`, { waitUntil: 'load' })
    await page.waitForSelector('.product-head')
    check('Ruta heredada · ?sku= abre ficha', (await page.locator('.product-head').count()) === 1)

    check('Escritorio · sin errores de consola', errors.length === 0, errors.slice(0, 2).join(' | '))
    await context.close()
  }

  // Precio: separador de miles y chip sin decimales
  section('Precio · inputs y chip · 1440×900')
  {
    const { context, page, errors } = await newPage(browser, { width: 1440, height: 900 })
    await go(page, `${base}#/catalogo`, '.catalog-layout')
    const minInput = page.locator('input[aria-label="Precio mínimo"]').first()
    const maxInput = page.locator('input[aria-label="Precio máximo"]').first()
    const domain = await page.evaluate(() => {
      const min = document.querySelector('input[type="range"][aria-label="Precio mínimo"]')
      const max = document.querySelector('input[type="range"][aria-label="Precio máximo"]')
      return { min: Number(min?.getAttribute('min') ?? 0), max: Number(max?.getAttribute('max') ?? 0) }
    })
    const hasRoom = domain.max - domain.min >= 500
    const minValue = hasRoom ? domain.min + 250 : domain.min
    const maxValue = hasRoom ? domain.min + 500 : domain.max
    await minInput.click()
    await minInput.fill(String(minValue))
    await maxInput.click()
    await maxInput.fill(String(maxValue))
    await page.keyboard.press('Enter')
    await page.waitForTimeout(200)
    const priceState = await page.evaluate(
      ({ minValue: minRaw, maxValue: maxRaw }) => {
        const fmt = new Intl.NumberFormat('es-ES', {
          useGrouping: 'always',
          maximumFractionDigits: 0,
        })
        const min = document.querySelector('input[aria-label="Precio mínimo"]')
        const max = document.querySelector('input[aria-label="Precio máximo"]')
        const chips = [...document.querySelectorAll('.active-filter')].map((el) =>
          (el.textContent || '').replace(/\s+/g, ' ').trim()
        )
        const priceChip = chips.find((text) => /€/.test(text) && /–/.test(text)) || ''
        return {
          min: min?.value ?? '',
          max: max?.value ?? '',
          priceChip,
          expectedMin: fmt.format(minRaw),
          expectedMax: fmt.format(maxRaw),
        }
      },
      { minValue, maxValue }
    )
    check(
      'Precio · input mínimo con separador de miles',
      priceState.min === priceState.expectedMin,
      `${priceState.min} (esperado ${priceState.expectedMin})`
    )
    check(
      'Precio · input máximo con separador de miles',
      priceState.max === priceState.expectedMax,
      `${priceState.max} (esperado ${priceState.expectedMax})`
    )
    check(
      'Precio · chip sin decimales y con guion largo',
      priceState.priceChip === `${priceState.expectedMin} € – ${priceState.expectedMax} €`,
      priceState.priceChip
    )
    check(
      'Precio · chip con separador de miles',
      /^\d{1,3}(?:\.\d{3})* € – \d{1,3}(?:\.\d{3})* €$/.test(priceState.priceChip),
      priceState.priceChip
    )
    check('Precio · sin errores de consola', errors.length === 0, errors.slice(0, 2).join(' | '))
    await context.close()
  }

  // Comparador: selección y bandeja
  section('Comparador · selección y bandeja · 1440×900')
  {
    const { context, page, errors } = await newPage(browser, { width: 1440, height: 900 })
    await go(page, `${base}#/catalogo`, '.catalog-layout')
    await page.evaluate(() => sessionStorage.clear())
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('.catalog-layout')

    const readTray = () =>
      page.evaluate(() => {
        const tray = document.querySelector('.compare-tray')
        if (!tray) return null
        const primary = tray.querySelector('.btn--primary')
        const ghost = tray.querySelector('.btn--ghost')
        return {
          text: (tray.innerText || '').replace(/\s+/g, ' ').trim(),
          count: (tray.querySelector('.compare-tray__count')?.textContent || '').trim(),
          chips: [...tray.querySelectorAll('.compare-tray__chip-name')].map((el) =>
            (el.textContent || '').trim()
          ),
          aria: tray.getAttribute('aria-label'),
          live: (tray.querySelector('[aria-live="polite"]')?.textContent || '').trim(),
          primaryDisabled: Boolean(primary && primary.disabled),
          ghost: Boolean(ghost),
        }
      })

    const buttons = page.locator('.card__compare')
    await buttons.nth(0).click()
    await page.waitForTimeout(150)
    const one = await readTray()
    check(
      'Bandeja · 1 seleccionado y Comparar desactivado',
      one !== null &&
        one.count === '1 / 4' &&
        one.chips.length === 1 &&
        one.primaryDisabled &&
        one.aria === 'Comparación' &&
        /1 PC seleccionado/.test(one.live),
      one ? JSON.stringify(one) : 'sin bandeja'
    )

    await buttons.nth(1).click()
    await page.waitForTimeout(150)
    const two = await readTray()
    check(
      'Bandeja · 2 / 4, dos chips y Comparar activo',
      two !== null &&
        two.count === '2 / 4' &&
        two.chips.length === 2 &&
        !two.primaryDisabled &&
        two.ghost,
      two ? JSON.stringify(two) : 'sin bandeja'
    )
    check(
      'Bandeja · nombres de chip ≤22 caracteres',
      two !== null && two.chips.every((name) => name.length <= 22),
      two ? two.chips.join(' | ') : 'sin bandeja'
    )

    await buttons.nth(2).click()
    await page.waitForTimeout(120)
    const three = await readTray()
    check(
      'Bandeja · 3 / 4',
      three !== null && three.count === '3 / 4' && three.chips.length === 3,
      three ? three.count : 'sin bandeja'
    )

    await buttons.nth(3).click()
    await page.waitForTimeout(120)
    const four = await readTray()
    const disabledState = await page.evaluate(() => {
      const all = [...document.querySelectorAll('.card__compare')]
      const pressed = all.filter((el) => el.getAttribute('aria-pressed') === 'true')
      const disabled = all.filter((el) => el.disabled)
      return {
        total: all.length,
        pressed: pressed.length,
        disabled: disabled.length,
        titles: [...new Set(disabled.map((el) => el.getAttribute('title')))],
      }
    })
    check(
      'Bandeja · 4 / 4 y resto de botones desactivados',
      four !== null &&
        four.count === '4 / 4' &&
        four.chips.length === 4 &&
        disabledState.pressed === 4 &&
        disabledState.disabled === disabledState.total - 4 &&
        disabledState.titles.length === 1 &&
        disabledState.titles[0] === 'Máximo 4 PCs',
      JSON.stringify({ four: four?.count, ...disabledState })
    )

    await page.locator('.site-nav__link').filter({ hasText: 'Favoritos' }).click()
    await page.waitForSelector('.favorites-head')
    await page.waitForTimeout(150)
    const afterNav = await readTray()
    check(
      'Bandeja · la selección sobrevive al cambiar de página',
      afterNav !== null && afterNav.count === '4 / 4',
      afterNav ? afterNav.count : 'sin bandeja'
    )

    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('.favorites-head')
    await page.waitForTimeout(150)
    const afterReload = await readTray()
    check(
      'Bandeja · la selección sobrevive a recargar',
      afterReload !== null && afterReload.count === '4 / 4',
      afterReload ? afterReload.count : 'sin bandeja'
    )

    await page.locator('.compare-tray .btn--primary').click()
    await page.waitForSelector('.compare-head')
    check(
      'Bandeja · Comparar abre las 4 columnas',
      (await page.locator('.compare-head-card').count()) === 4
    )

    await go(page, `${base}#/catalogo`, '.catalog-layout')
    await page.locator('.compare-tray .btn--ghost').click()
    await page.waitForTimeout(150)
    check(
      'Bandeja · Vaciar quita la bandeja',
      (await page.locator('.compare-tray').count()) === 0
    )

    const clearButtons = page.locator('.card__compare')
    await clearButtons.nth(0).click()
    await clearButtons.nth(1).click()
    await page.waitForTimeout(400)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(350)
    const gap = await page.evaluate(() => {
      const footer = document.querySelector('.site-footer')
      const tray = document.querySelector('.compare-tray')
      if (!footer || !tray) return null
      const f = footer.getBoundingClientRect()
      const t = tray.getBoundingClientRect()
      return {
        footerBottom: Math.round(f.bottom * 10) / 10,
        trayTop: Math.round(t.top * 10) / 10,
        gap: Math.round((t.top - f.bottom) * 10) / 10,
      }
    })
    check(
      'Bandeja · no tapa el pie al llegar al final',
      gap !== null && gap.gap >= 7.5,
      gap ? JSON.stringify(gap) : 'sin footer o bandeja'
    )
    check(
      'Bandeja · sin errores de consola',
      errors.length === 0,
      errors.slice(0, 2).join(' | ')
    )
    await context.close()
  }

  // Comparador: bandeja móvil
  section('Comparador · bandeja móvil · 390×844')
  {
    const { context, page, errors } = await newPage(browser, { width: 390, height: 844 })
    await go(page, `${base}#/catalogo`, '.catalog-layout')
    await page.evaluate(() => sessionStorage.clear())
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('.catalog-layout')
    const buttons = page.locator('.card__compare')
    await buttons.nth(0).click()
    await buttons.nth(1).click()
    await page.waitForTimeout(400)
    const tray = await page.evaluate(() => {
      const el = document.querySelector('.compare-tray')
      const tab = document.querySelector('.tab-bar')
      if (!el || !tab) return null
      const box = el.getBoundingClientRect()
      const tabBox = tab.getBoundingClientRect()
      const style = getComputedStyle(el)
      const chips = document.querySelector('.compare-tray__chips')
      return {
        height: Math.round(box.height),
        radius: Number.parseFloat(style.borderRadius),
        left: Math.round(box.left),
        right: Math.round(window.innerWidth - box.right),
        count: (document.querySelector('.compare-tray__count--mobile')?.textContent || '').trim(),
        chipsDisplay: chips ? getComputedStyle(chips).display : '',
        tabGap: Math.round((tabBox.top - box.bottom) * 10) / 10,
      }
    })
    check(
      'Bandeja móvil · 56px, radio 16, 12px a cada lado y sin chips',
      tray !== null &&
        tray.height === 56 &&
        Math.abs(tray.radius - 16) <= 0.5 &&
        tray.left === 12 &&
        tray.right === 12 &&
        tray.chipsDisplay === 'none' &&
        tray.count === '2 seleccionados',
      tray ? JSON.stringify(tray) : 'sin bandeja'
    )
    check(
      'Bandeja móvil · no tapa la tab bar',
      tray !== null && tray.tabGap >= 10,
      tray ? `${tray.tabGap}px` : 'sin bandeja'
    )

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(350)
    const gap = await page.evaluate(() => {
      const footer = document.querySelector('.site-footer')
      const el = document.querySelector('.compare-tray')
      if (!footer || !el) return null
      const f = footer.getBoundingClientRect()
      const t = el.getBoundingClientRect()
      return {
        footerBottom: Math.round(f.bottom * 10) / 10,
        trayTop: Math.round(t.top * 10) / 10,
        gap: Math.round((t.top - f.bottom) * 10) / 10,
      }
    })
    check(
      'Bandeja móvil · no tapa el pie al llegar al final',
      gap !== null && gap.gap >= 7.5,
      gap ? JSON.stringify(gap) : 'sin footer o bandeja'
    )
    check(
      'Bandeja móvil · sin errores de consola',
      errors.length === 0,
      errors.slice(0, 2).join(' | ')
    )
    await context.close()
  }

  // Interacciones móviles
  section('Interacciones · 390×844')
  {
    const { context, page, errors } = await newPage(browser, { width: 390, height: 844 })
    await go(page, `${base}#/catalogo`, '.catalog-layout')
    await page.locator('.mobile-filter-btn').click()
    await page.waitForTimeout(400)
    check('Móvil · bottom sheet abierto', await page.locator('.sheet.is-open').isVisible())
    const sheetAudit = await page.evaluate(() => {
      const sheet = document.querySelector('.sheet')
      const body = document.querySelector('.sheet__body')
      const search = document.querySelector('.sheet__body .search-field')
      const button = [...document.querySelectorAll('.sheet__foot .btn')].find((el) =>
        /^Ver \d+ resultados$/.test((el.textContent || '').trim())
      )
      const backdrop = document.querySelector('.sheet-backdrop')
      const tab = document.querySelector('.tab-bar')
      const z = (el) => (el ? Number(getComputedStyle(el).zIndex) : null)
      const rect = (el) => (el ? el.getBoundingClientRect() : null)
      const sheetRect = rect(sheet)
      const bodyRect = rect(body)
      const searchRect = rect(search)
      const buttonRect = rect(button)
      const hit = buttonRect
        ? document.elementFromPoint(
            buttonRect.left + buttonRect.width / 2,
            buttonRect.top + buttonRect.height / 2
          )
        : null
      return {
        height: sheetRect ? sheetRect.height : 0,
        inner: window.innerHeight,
        button: Boolean(button),
        buttonHit: Boolean(button && hit && (hit === button || button.contains(hit))),
        searchVisible: Boolean(
          searchRect &&
            bodyRect &&
            sheetRect &&
            searchRect.top >= bodyRect.top - 1 &&
            searchRect.top >= sheetRect.top - 1 &&
            searchRect.bottom <= bodyRect.bottom + 1
        ),
        ariaHidden: tab ? tab.getAttribute('aria-hidden') : null,
        tabZ: z(tab),
        backdropZ: z(backdrop),
        sheetZ: z(sheet),
        scrollTop: body ? body.scrollTop : null,
      }
    })
    check(
      'Móvil · hoja al 85 % del alto',
      Math.abs(sheetAudit.height - sheetAudit.inner * 0.85) <= 2,
      `${Math.round(sheetAudit.height)} de ${sheetAudit.inner}`
    )
    check(
      'Móvil · botón "Ver n resultados" recibe el toque',
      sheetAudit.button && sheetAudit.buttonHit,
      JSON.stringify({ button: sheetAudit.button, hit: sheetAudit.buttonHit })
    )
    check(
      'Móvil · búsqueda visible completa al abrir',
      sheetAudit.searchVisible && sheetAudit.scrollTop === 0,
      JSON.stringify({ visible: sheetAudit.searchVisible, scrollTop: sheetAudit.scrollTop })
    )
    check(
      'Móvil · tab bar tapada por el backdrop',
      sheetAudit.ariaHidden === 'true' &&
        sheetAudit.tabZ < sheetAudit.backdropZ &&
        sheetAudit.backdropZ < sheetAudit.sheetZ,
      JSON.stringify({
        aria: sheetAudit.ariaHidden,
        tab: sheetAudit.tabZ,
        backdrop: sheetAudit.backdropZ,
        sheet: sheetAudit.sheetZ,
      })
    )
    check('Móvil · scroll bloqueado', await page.evaluate(() => document.body.classList.contains('is-locked')))
    const focusedInside = await page.evaluate(() => {
      const sheet = document.querySelector('.sheet')
      return Boolean(sheet && document.activeElement && sheet.contains(document.activeElement))
    })
    check('Móvil · foco dentro del sheet', focusedInside)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(450)
    check('Móvil · Escape cierra el sheet', !(await page.locator('.sheet.is-open').isVisible()))
    check('Móvil · scroll liberado', await page.evaluate(() => !document.body.classList.contains('is-locked')))
    check('Móvil · sin errores de consola', errors.length === 0, errors.slice(0, 2).join(' | '))
    await context.close()
  }

  // Favoritos: estrella táctica y línea de precio guardado
  section('Favoritos · estrella · 390×844')
  {
    const { context, page, errors } = await newPage(browser, { width: 390, height: 844 })
    await go(page, `${base}#/catalogo`, '.catalog-layout')
    await page.locator('[data-card="true"] .card__fav').first().click()
    await page.waitForTimeout(160)
    await page.goto(`${base}#/favoritos`, { waitUntil: 'load' })
    await page.waitForSelector('.favorites-head')
    await page.waitForSelector('[data-card="true"] .card__fav')
    const fav = await page.evaluate(() => {
      const card = document.querySelector('[data-card="true"]')
      const button = card?.querySelector('.card__fav')
      const glyph = card?.querySelector('.card__fav-glyph')
      if (!card || !button) return null
      const c = card.getBoundingClientRect()
      const b = button.getBoundingClientRect()
      const g = glyph ? glyph.getBoundingClientRect() : null
      const style = getComputedStyle(button)
      return {
        margins: {
          left: b.left - c.left,
          top: b.top - c.top,
          right: c.right - b.right,
          bottom: c.bottom - b.bottom,
        },
        background: style.backgroundColor,
        glyph: g ? { width: Math.round(g.width), height: Math.round(g.height) } : null,
        pressed: button.getAttribute('aria-pressed'),
        saved: (card.querySelector('.card__saved')?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim(),
      }
    })
    check(
      'Favoritos móvil · estrella táctil 44×44 dentro de la tarjeta',
      Boolean(
        fav &&
          fav.margins.left >= 3.5 &&
          fav.margins.top >= 3.5 &&
          fav.margins.right >= 3.5 &&
          fav.margins.bottom >= 3.5 &&
          fav.glyph &&
          fav.glyph.width === 32 &&
          fav.glyph.height === 32
      ),
      fav ? JSON.stringify({ margins: fav.margins, glyph: fav.glyph }) : 'sin tarjeta'
    )
    check(
      'Favoritos móvil · estrella activa sin fondo circular',
      Boolean(fav && fav.pressed === 'true' && /rgba?\(0, 0, 0, 0\)|transparent/.test(fav.background)),
      fav ? `${fav.pressed} · ${fav.background}` : 'sin tarjeta'
    )
    check(
      'Favoritos móvil · línea de precio guardado',
      Boolean(fav && /^Guardado el \d{1,2} [a-z]{3} a .+ · mismo precio$/.test(fav.saved)),
      fav ? fav.saved : 'sin línea'
    )
    await page.evaluate(() => {
      const key = 'pccom:favorites:meta'
      const raw = localStorage.getItem(key)
      if (!raw) return
      const meta = JSON.parse(raw)
      const sku = Object.keys(meta)[0]
      if (!sku) return
      meta[sku].price = Number(meta[sku].price) + 100
      localStorage.setItem(key, JSON.stringify(meta))
    })
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('.favorites-head')
    await page.waitForSelector('.card__saved')
    const changedSaved = await page.evaluate(() => {
      const el = document.querySelector('.card__saved')
      const delta = el?.querySelector('.card__saved-delta')
      return {
        text: (el?.textContent || '').replace(/\s+/g, ' ').trim(),
        color: delta ? getComputedStyle(delta).color : '',
      }
    })
    check(
      'Favoritos móvil · precio cambiado desde que se guardó',
      /^Desde que lo guardaste: ▼ −/.test(changedSaved.text) &&
        /61, 220, 151/.test(changedSaved.color),
      `${changedSaved.text} · ${changedSaved.color}`
    )
    check('Favoritos estrella · sin errores de consola', errors.length === 0, errors.slice(0, 2).join(' | '))
    await context.close()
  }

  // Tooltip táctil anclado y contenido en el gráfico
  section('Tooltip táctil · 390×844')
  {
    const { context, page, errors } = await newPage(browser, { width: 390, height: 844 })
    await go(page, `${base}#/product/${encodeURIComponent(sku)}`, '.product-head')
    const chartBox = await page.locator('.chart').boundingBox()
    if (chartBox) {
      const y = chartBox.y + Math.min(120, chartBox.height / 2)
      await page.evaluate(
        ({ x, y: tapY }) => {
          document.querySelector('.chart__svg')?.dispatchEvent(
            new PointerEvent('pointerdown', {
              bubbles: true,
              clientX: x,
              clientY: tapY,
              pointerType: 'touch',
            })
          )
        },
        { x: chartBox.x + chartBox.width - 12, y }
      )
      await page.waitForTimeout(150)
      const tip = await page.evaluate(() => {
        const chart = document.querySelector('.chart')
        const tooltip = document.querySelector('.chart-tooltip')
        if (!chart || !tooltip) return null
        const c = chart.getBoundingClientRect()
        const t = tooltip.getBoundingClientRect()
        return {
          width: Math.round(t.width),
          left: Math.round(t.left),
          right: Math.round(t.right),
          chartLeft: Math.round(c.left),
          chartRight: Math.round(c.right),
          pinned: tooltip.classList.contains('is-pinned'),
        }
      })
      check(
        'Móvil · toque fija el tooltip',
        Boolean(tip && tip.width > 0 && tip.pinned),
        tip ? JSON.stringify(tip) : 'ausente'
      )
      check(
        'Móvil · tooltip dentro del gráfico',
        Boolean(tip && tip.left >= tip.chartLeft - 1 && tip.right <= tip.chartRight + 1),
        tip ? `${tip.left}–${tip.right} en ${tip.chartLeft}–${tip.chartRight}` : 'ausente'
      )
      await page.evaluate(
        ({ x, y: tapY }) => {
          document.querySelector('.chart__svg')?.dispatchEvent(
            new PointerEvent('pointerdown', {
              bubbles: true,
              clientX: x,
              clientY: tapY,
              pointerType: 'touch',
            })
          )
        },
        { x: chartBox.x + 20, y }
      )
      await page.waitForTimeout(120)
      check('Móvil · segundo toque fuera cierra el tooltip', (await page.locator('.chart-tooltip').count()) === 0)
    }
    check('Tooltip táctil · sin errores de consola', errors.length === 0, errors.slice(0, 2).join(' | '))
    await context.close()
  }

  // Movimiento real (sin reduced-motion) y gráfica con teclado
  section('Movimiento y teclado · 1440×900')
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const errors = []
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(base, { waitUntil: 'load' })
    await page.waitForSelector('.hero')
    await page.waitForTimeout(1400)
    const heroTransform = await page.evaluate(() => {
      const span = document.querySelector('.hero__line > span')
      return span ? getComputedStyle(span).transform : null
    })
    check(
      'Movimiento · hero termina en su sitio',
      heroTransform === 'none' || /matrix\(1, 0, 0, 1, 0, 0\)/.test(heroTransform || ''),
      heroTransform || 'sin span'
    )
    await page.evaluate(() => window.scrollTo(0, 900))
    await page.waitForTimeout(1400)
    const dash = await page.evaluate(() => {
      const line = document.querySelector('.chart__line')
      return line ? getComputedStyle(line).strokeDashoffset : null
    })
    check('Movimiento · línea dibujada', dash !== null && (dash === '0px' || dash === '0'), dash || 'sin línea')
    await page.locator('.chart__svg').focus()
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(200)
    const tooltip = await page.locator('.chart-tooltip').isVisible().catch(() => false)
    const live = await page.locator('.chart [aria-live="polite"]').textContent().catch(() => '')
    check(
      'Gráfica · tooltip y aria-live con teclado',
      tooltip && (live || '').trim().length > 0,
      (live || '').trim().slice(0, 70)
    )
    check('Movimiento · sin errores de consola', errors.length === 0, errors.slice(0, 2).join(' | '))
    await context.close()
  }

  // Filtros desde la URL
  section('Filtros URL · 1440×900')
  {
    const { context, page, errors } = await newPage(browser, { width: 1440, height: 900 })
    const expected = prices.filter(
      (product) =>
        !product.isDiscontinued &&
        product.currentPrice !== null &&
        product.currentPrice >= 2000 &&
        product.currentPrice <= 2500 &&
        product.cpuFamily === 'Ryzen 7'
    )
    const url = `${base}#/catalogo?min=2000&max=2500&cpu=${encodeURIComponent(
      'Ryzen 7'
    )}&sort=price-desc`
    await go(page, url, '.catalog-layout')
    await page.waitForSelector('[data-card="true"]')
    const state = await page.evaluate(() => {
      const countText = document.querySelector('.results-bar__count strong')?.textContent || ''
      const price = (card) => {
        const el = card.querySelector('.card__price-main .price')
        if (!el) return null
        const text = (el.textContent || '').replace(/\s+/g, '').replace(/€/g, '')
        const parsed = Number(text.replace(/\./g, '').replace(',', '.'))
        return Number.isFinite(parsed) ? parsed : null
      }
      const cards = [...document.querySelectorAll('[data-card="true"]')]
      const cpuRow = [...document.querySelectorAll('.check-row')].find(
        (row) =>
          (row.querySelector('.check-row__text')?.textContent || '').trim() === 'Ryzen 7'
      )
      const cpuInput = cpuRow?.querySelector('input[type="checkbox"]')
      return {
        count: Number.parseInt(countText.replace(/\D+/g, ''), 10) || 0,
        prices: cards.map(price).filter((value) => value !== null),
        chips: [...document.querySelectorAll('.active-filter')].map((el) =>
          (el.textContent || '').replace(/\s+/g, ' ').trim()
        ),
        cpuChecked: Boolean(cpuInput?.checked),
        minValue: document.querySelector('input[aria-label="Precio mínimo"]')?.value || '',
        maxValue: document.querySelector('input[aria-label="Precio máximo"]')?.value || '',
        sort: (document.querySelector('.sort-btn__value')?.textContent || '').trim(),
      }
    })
    check(
      'Filtros URL · resultados coinciden con prices.json',
      state.count === expected.length,
      `${state.count} en pantalla · ${expected.length} esperados`
    )
    check(
      'Filtros URL · chips de precio y CPU visibles',
      state.chips.some((chip) => /2\.000 € – 2\.500 €/.test(chip)) &&
        state.chips.some((chip) => /CPU · Ryzen 7/.test(chip)),
      state.chips.join(' | ')
    )
    check(
      'Filtros URL · precios en orden descendente',
      state.prices.length > 1 &&
        state.prices.every((value, index) => index === 0 || state.prices[index - 1] >= value),
      state.prices.slice(0, 6).join(', ')
    )
    check(
      'Filtros URL · checkbox Ryzen 7 marcado y precio restaurado',
      state.cpuChecked && state.minValue === '2.000' && state.maxValue === '2.500',
      JSON.stringify({ cpu: state.cpuChecked, min: state.minValue, max: state.maxValue })
    )
    check(
      'Filtros URL · orden de la URL restaurado',
      state.sort === 'Precio: mayor a menor',
      state.sort
    )
    check('Filtros URL · sin errores de consola', errors.length === 0, errors.slice(0, 2).join(' | '))
    await context.close()
  }

  // Sincronización URL ↔ filtros, recarga y vuelta desde el detalle
  section('Filtros URL · sincronización · 1440×900')
  {
    const { context, page, errors } = await newPage(browser, { width: 1440, height: 900 })
    await go(page, `${base}#/catalogo`, '.catalog-layout')
    await page.waitForSelector('input[aria-label="Buscar productos"]')
    const search = page.locator('input[aria-label="Buscar productos"]').first()
    await search.fill('ryzen')
    await page.waitForTimeout(450)
    const hashAfterSearch = await page.evaluate(() => window.location.hash)
    check(
      'Filtros URL · el buscador actualiza location.hash tras 300 ms',
      /q=ryzen/.test(hashAfterSearch),
      hashAfterSearch
    )
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('input[aria-label="Buscar productos"]')
    await page.waitForTimeout(200)
    const afterReload = await page.evaluate(() => ({
      hash: window.location.hash,
      search: document.querySelector('input[aria-label="Buscar productos"]')?.value || '',
    }))
    check(
      'Filtros URL · recargar conserva el filtro',
      afterReload.search === 'ryzen' && afterReload.hash === hashAfterSearch,
      JSON.stringify(afterReload)
    )

    await go(
      page,
      `${base}#/catalogo?min=1500&max=2500&cpu=${encodeURIComponent('Ryzen 7')}&sort=name`,
      '.catalog-layout'
    )
    await page.waitForSelector('[data-card="true"]')
    await page.evaluate(() => window.scrollTo(0, 700))
    await page.waitForTimeout(200)
    const before = await page.evaluate(() => ({
      hash: window.location.hash,
      scroll: window.scrollY,
    }))
    const clicked = await page.evaluate(() => {
      const links = [...document.querySelectorAll('[data-card="true"] .card__title a')]
      const link = links.find((element) => {
        const box = element.getBoundingClientRect()
        return box.top > 120 && box.bottom < window.innerHeight - 120
      })
      if (!link) return false
      link.click()
      return true
    })
    check('Filtros URL · clic en tarjeta del catálogo filtrado', clicked)
    await page.waitForSelector('.product-head')
    await page.locator('.back-link').click()
    await page.waitForSelector('.catalog-layout')
    await page.waitForTimeout(600)
    const after = await page.evaluate(() => {
      const cpuRow = [...document.querySelectorAll('.check-row')].find(
        (row) =>
          (row.querySelector('.check-row__text')?.textContent || '').trim() === 'Ryzen 7'
      )
      return {
        hash: window.location.hash,
        scroll: window.scrollY,
        cpuChecked: Boolean(cpuRow?.querySelector('input[type="checkbox"]')?.checked),
        sort: (document.querySelector('.sort-btn__value')?.textContent || '').trim(),
      }
    })
    check(
      'Filtros URL · volver del detalle conserva filtros y orden',
      after.hash === before.hash &&
        after.cpuChecked &&
        after.sort === 'Nombre A–Z',
      JSON.stringify(after)
    )
    check(
      'Filtros URL · volver del detalle conserva el scroll (±2 px)',
      Math.abs(after.scroll - before.scroll) <= 2,
      `${before.scroll} → ${after.scroll}`
    )
    check(
      'Filtros URL · sincronización sin errores de consola',
      errors.length === 0,
      errors.slice(0, 2).join(' | ')
    )
    await context.close()
  }

  // Query inválida
  section('Filtros URL · query inválida · 1440×900')
  {
    const { context, page, errors } = await newPage(browser, { width: 1440, height: 900 })
    const activeCount = prices.filter((product) => !product.isDiscontinued).length
    await go(page, `${base}#/catalogo?min=abc&sort=xyz&cpu=Nada`, '.catalog-layout')
    await page.waitForSelector('.results-bar__count strong')
    await page.waitForTimeout(150)
    const invalid = await page.evaluate(() => {
      const countText = document.querySelector('.results-bar__count strong')?.textContent || ''
      return {
        count: Number.parseInt(countText.replace(/\D+/g, ''), 10) || 0,
        chips: document.querySelectorAll('.active-filter').length,
      }
    })
    check(
      'Filtros URL · query inválida muestra todo el catálogo',
      invalid.count === activeCount && invalid.chips === 0,
      `${invalid.count}/${activeCount} · ${invalid.chips} chips`
    )
    check(
      'Filtros URL · query inválida sin errores de consola',
      errors.length === 0,
      errors.slice(0, 2).join(' | ')
    )
    await context.close()
  }

  // Copiar enlace
  section('Copiar enlace · 1440×900')
  {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      permissions: ['clipboard-read', 'clipboard-write'],
    })
    const page = await context.newPage()
    const errors = []
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    page.on('pageerror', (error) => errors.push(String(error)))
    await go(
      page,
      `${base}#/catalogo?min=2000&max=2500&cpu=${encodeURIComponent('Ryzen 7')}&sort=price-desc`,
      '.catalog-layout'
    )
    await page.waitForSelector('.copy-link-btn')
    const expectedUrl = await page.evaluate(() => window.location.href)
    await page.locator('.copy-link-btn').click()
    await page.waitForTimeout(160)
    const copyState = await page.evaluate(async () => ({
      url: window.location.href,
      clipboard: await navigator.clipboard.readText(),
      toast: (document.querySelector('.copy-toast')?.textContent || '').trim(),
      role: document.querySelector('.copy-toast')?.getAttribute('role') || '',
    }))
    check(
      'Copiar enlace · portapapeles = location.href',
      copyState.clipboard === copyState.url && copyState.url === expectedUrl,
      `${copyState.clipboard} vs ${copyState.url}`
    )
    check(
      'Copiar enlace · toast "Enlace copiado" con role=status',
      copyState.toast === 'Enlace copiado' && copyState.role === 'status',
      JSON.stringify({ toast: copyState.toast, role: copyState.role })
    )
    await page.waitForTimeout(2100)
    check(
      'Copiar enlace · el toast desaparece a los 2 s',
      (await page.locator('.copy-toast').count()) === 0
    )
    check('Copiar enlace · sin errores de consola', errors.length === 0, errors.slice(0, 2).join(' | '))
    await context.close()
  }

  section('Copiar enlace · 390×844')
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      permissions: ['clipboard-read', 'clipboard-write'],
    })
    const page = await context.newPage()
    const errors = []
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    page.on('pageerror', (error) => errors.push(String(error)))
    await go(page, `${base}#/catalogo`, '.catalog-layout')
    await page.waitForSelector('.copy-link-btn')
    await page.locator('.copy-link-btn').click()
    await page.waitForTimeout(160)
    const mobile = await page.evaluate(() => {
      const toast = document.querySelector('.copy-toast')
      const tab = document.querySelector('.tab-bar')
      if (!toast || !tab) return null
      const t = toast.getBoundingClientRect()
      const b = tab.getBoundingClientRect()
      return {
        toast: (toast.textContent || '').trim(),
        role: toast.getAttribute('role'),
        toastBottom: Math.round(t.bottom * 10) / 10,
        toastCenter: Math.round((t.left + t.right) * 5) / 10,
        viewportCenter: Math.round(window.innerWidth * 5) / 10,
        tabTop: Math.round(b.top * 10) / 10,
        toastSize: Number.parseFloat(getComputedStyle(toast).fontSize),
        toastFamily: getComputedStyle(toast).fontFamily,
      }
    })
    check(
      'Copiar enlace móvil · toast centrado y por encima de la tab bar',
      Boolean(
        mobile &&
          mobile.toast === 'Enlace copiado' &&
          mobile.role === 'status' &&
          Math.abs(mobile.toastCenter - mobile.viewportCenter) <= 1 &&
          mobile.toastBottom <= mobile.tabTop + 0.5
      ),
      mobile ? JSON.stringify(mobile) : 'sin toast'
    )
    check(
      'Copiar enlace móvil · toast mono 12',
      Boolean(
        mobile &&
          Math.abs(mobile.toastSize - 12) <= 0.5 &&
          /Geist Mono/i.test(mobile.toastFamily)
      ),
      mobile ? `${mobile.toastSize}px · ${mobile.toastFamily}` : 'sin toast'
    )
    check('Copiar enlace móvil · sin errores de consola', errors.length === 0, errors.slice(0, 2).join(' | '))
    await context.close()
  }

  // Comparador: SKUs desconocidos y estado vacío
  section('Comparador · SKUs desconocidos')
  for (const width of [1440, 390]) {
    const { context, page, errors } = await newPage(browser, {
      width,
      height: width === 390 ? 844 : 900,
    })
    const label = width === 390 ? '390×844' : '1440×900'
    await go(
      page,
      `${base}#/comparar?skus=${compareSkus[0]},NO-EXISTE,${compareSkus[1]}`,
      '.compare-head'
    )
    await page.waitForTimeout(250)
    const partial = await page.evaluate(() => ({
      cards: document.querySelectorAll('.compare-head-card').length,
      note: (document.querySelector('.compare-note')?.textContent || '').replace(/\s+/g, ' ').trim(),
      empty: Boolean(document.querySelector('.compare-empty')),
    }))
    check(
      `Comparador SKUs desconocidos ${label} · compara los válidos y avisa`,
      partial.cards === 2 &&
        !partial.empty &&
        partial.note === 'Algún PC ya no está en el catálogo',
      JSON.stringify(partial)
    )

    await go(page, `${base}#/comparar?skus=NO-EXISTE,OTRO-TAMPOCO`, '.compare-empty')
    const empty = await page.evaluate(() => {
      const box = document.querySelector('.compare-empty')
      return {
        heading: (box?.querySelector('h3')?.textContent || '').trim(),
        text: (box?.querySelector('p')?.textContent || '').replace(/\s+/g, ' ').trim(),
        link: (box?.querySelector('a')?.textContent || '').replace(/\s+/g, ' ').trim(),
        note: (document.querySelector('.compare-note')?.textContent || '').replace(/\s+/g, ' ').trim(),
        icon: Boolean(box?.querySelector('svg')),
        minHeight: box ? Math.round(box.getBoundingClientRect().height) : 0,
      }
    })
    check(
      `Comparador SKUs desconocidos ${label} · menos de 2 válidos muestra el estado vacío`,
      empty.heading === 'Elige al menos 2 PCs' &&
        empty.text === 'Pulsa el botón de comparar en las tarjetas del catálogo.' &&
        empty.link === 'Ir al catálogo' &&
        empty.icon &&
        empty.note === 'Algún PC ya no está en el catálogo' &&
        empty.minHeight >= (width === 390 ? 844 : 900) * 0.5 - 2,
      JSON.stringify(empty)
    )

    await go(page, `${base}#/comparar`, '.compare-empty')
    const bare = await page.evaluate(
      () => (document.querySelector('.compare-empty h3')?.textContent || '').trim()
    )
    check(
      `Comparador SKUs desconocidos ${label} · sin skus muestra el estado vacío`,
      bare === 'Elige al menos 2 PCs',
      bare
    )
    check(
      `Comparador SKUs desconocidos ${label} · sin errores de consola`,
      errors.length === 0,
      errors.slice(0, 2).join(' | ')
    )
    await context.close()
  }

  return sku
}

/* ------------------------------------------------------------------ */
/* Comprobaciones sintéticas                                          */
/* ------------------------------------------------------------------ */

async function checkSynthetic(browser, dataset, name, expectations) {
  section(`Sintético · ${name}`)
  const dir = await buildSyntheticSite(dataset)
  const { server, port } = await serveStatic(dir)
  const base = `http://127.0.0.1:${port}${BASE_PATH}`
  try {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      const { context, page, errors } = await newPage(browser, viewport)
      await go(page, base, '.hero')
      const metrics = await measure(page)
      check(
        `Sintético ${name} ${viewport.width} · sin scroll horizontal`,
        metrics.scrollWidth <= viewport.width + 1,
        `${metrics.scrollWidth}px`
      )
      if (expectations.stale) {
        const strip = await page.evaluate(() => {
          const el = document.querySelector('.stale-strip')
          if (!el) return null
          const box = el.getBoundingClientRect()
          return { text: (el.textContent || '').trim(), height: Math.round(box.height) }
        })
        const today = new Date().toISOString().slice(0, 10)
        const days = Math.round(
          (Date.parse(`${today}T00:00:00Z`) -
            Date.parse(`${dataset.meta.lastScrape}T00:00:00Z`)) /
            86_400_000
        )
        check(
          `Sintético ${name} · franja de datos obsoletos`,
          Boolean(strip) && strip.text.includes(`hace ${days} días`) && Math.abs(strip.height - 37) <= 1,
          strip ? `${strip.text} · ${strip.height}px` : 'ausente'
        )
      }
      if (expectations.mobileHistory && viewport.width === 390) {
        await go(page, `${base}#/product/${encodeURIComponent(dataset.focus)}`, '.product-head')
        const mobileHistory = await page.evaluate(() => {
          const list = document.querySelector('.history-list')
          const more = document.querySelector('.history-list__more')
          return {
            hasList: Boolean(list),
            rows: list ? list.querySelectorAll('.history-list__row').length : 0,
            more: more ? (more.textContent || '').trim() : '',
            moreMd: more ? more.classList.contains('btn--md') : false,
          }
        })
        check(
          `Sintético ${name} 390 · historial 10 filas y "Ver todo"`,
          mobileHistory.hasList &&
            mobileHistory.rows === 10 &&
            mobileHistory.moreMd &&
            /^Ver todo \(\d+\)$/.test(mobileHistory.more),
          `${mobileHistory.rows} filas · ${mobileHistory.more || 'sin botón'}`
        )
        if (mobileHistory.more) {
          const expected = Number.parseInt(mobileHistory.more.replace(/\D+/g, ''), 10)
          await page.locator('.history-list__more').click()
          await page.waitForTimeout(120)
          const expanded = await page.evaluate(
            () => document.querySelectorAll('.history-list__row').length
          )
          check(
            `Sintético ${name} 390 · "Ver todo" muestra el histórico completo`,
            expanded === expected,
            `${expanded} de ${expected} filas`
          )
        }
      }
      check(`Sintético ${name} ${viewport.width} · sin errores`, errors.length === 0, errors.slice(0, 2).join(' | '))
      await context.close()
    }

    const { context, page, errors } = await newPage(browser, { width: 1440, height: 900 })
    await go(page, `${base}#/product/${encodeURIComponent(dataset.focus)}`, '.product-head')
    const chart = await chartMetrics(page)
    checkChart(`Sintético ${name}`, chart, expectations.chart || {})
    if (expectations.minEqualsCurrent) {
      const formats = await page.evaluate(() => {
        const current = document.querySelector('.product-price__value')
        const stat = [...document.querySelectorAll('.stat')].find((el) =>
          /Mínimo histórico/.test(el.querySelector('.stat__key')?.textContent || '')
        )
        const min = stat ? stat.querySelector('.stat__value') : null
        const norm = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '')
        return {
          current: norm(current),
          min: norm(min),
          currentCents: current?.querySelector('.price__dec')?.textContent || '',
          minCents: min?.querySelector('.price__dec')?.textContent || '',
        }
      })
      check(
        `Sintético ${name} · mínimo = actual con el mismo formato`,
        formats.current.length > 0 &&
          formats.current === formats.min &&
          formats.currentCents === formats.minCents,
        `${formats.current} vs ${formats.min}`
      )
    }
    if (expectations.priceAxis) {
      const entries = dataset.history[dataset.focus] || []
      const maxPrice = Math.max(...entries.map((entry) => entry[1]))
      const info = await page.evaluate(() => {
        const svg = document.querySelector('.chart__svg')
        return {
          axisMax: Number(svg ? svg.getAttribute('data-axis-max') : NaN),
          top: Number(svg ? svg.getAttribute('data-plot-top') : NaN),
          bottom: Number(svg ? svg.getAttribute('data-plot-bottom') : NaN),
          dots: [...document.querySelectorAll('.chart__dot')].map((dot) =>
            Number(dot.getAttribute('cy'))
          ),
          pvpr: Boolean(document.querySelector('.chart__pvpr')),
        }
      })
      const inner = info.bottom - info.top
      const low = info.top + inner * 0.2
      const high = info.top + inner * 0.8
      check(
        `Sintético ${name} · eje Y ≤ 1,1 × máximo observado`,
        Number.isFinite(info.axisMax) && info.axisMax <= maxPrice * 1.1 + 0.5,
        `${info.axisMax} ≤ ${(maxPrice * 1.1).toFixed(1)}`
      )
      check(
        `Sintético ${name} · línea entre 20 % y 80 % del área`,
        info.dots.length > 0 &&
          info.dots.every((value) => value >= low - 0.5 && value <= high + 0.5),
        `${info.dots.map((value) => value.toFixed(1)).join(', ')} en [${low.toFixed(
          1
        )}, ${high.toFixed(1)}]`
      )
      check(`Sintético ${name} · PVPR oculto por defecto`, !info.pvpr)
    }
    if (expectations.singlePoint) {
      check(
        `Sintético ${name} · texto de 1 día`,
        chart.emptyNote.some((note) => /Historial en construcción · 1 día/.test(note)),
        chart.emptyNote.join(' | ')
      )
    }
    if (expectations.milestone) {
      check(
        `Sintético ${name} · hito Black Friday`,
        chart.milestones.some((label) => /Black Friday/.test(label)),
        chart.milestones.join(' | ')
      )
    }
    check(`Sintético ${name} · ficha sin errores`, errors.length === 0, errors.slice(0, 2).join(' | '))
    await context.close()

    if (dataset.discontinued) {
      const detail = await newPage(browser, { width: 1440, height: 900 })
      await go(detail.page, `${base}#/product/${encodeURIComponent(dataset.discontinued)}`, '.product-head')
      const badges = await detail.page.evaluate(() =>
        [...document.querySelectorAll('.badge')].map((el) => (el.textContent || '').trim())
      )
      check(
        `Sintético ${name} · badge descatalogado`,
        badges.some((label) => /Descatalogado/i.test(label)),
        badges.join(' | ')
      )
      await detail.context.close()
    }

    if (dataset.fresh) {
      const detail = await newPage(browser, { width: 1440, height: 900 })
      await go(detail.page, `${base}#/product/${encodeURIComponent(dataset.fresh)}`, '.product-head')
      const badges = await detail.page.evaluate(() =>
        [...document.querySelectorAll('.badge')].map((el) => (el.textContent || '').trim())
      )
      check(
        `Sintético ${name} · badge nuevo`,
        badges.some((label) => /Nuevo/i.test(label)),
        badges.join(' | ')
      )
      await detail.context.close()
    }
  } finally {
    server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/* ------------------------------------------------------------------ */
/* Comprobaciones sintéticas del comparador                           */
/* ------------------------------------------------------------------ */

async function checkCompareSynthetic(browser, dataset, name, expectedBest) {
  section(`Sintético comparador · ${name}`)
  const dir = await buildSyntheticSite(dataset)
  const { server, port } = await serveStatic(dir)
  const base = `http://127.0.0.1:${port}${BASE_PATH}`
  try {
    const { context, page, errors } = await newPage(browser, { width: 1440, height: 900 })
    const skus = dataset.products.map((product) => product.sku)
    await go(page, `${base}#/comparar?skus=${skus.join(',')}`, '.compare-head')
    await page.waitForTimeout(400)
    const audit = await page.evaluate(() => ({
      cards: document.querySelectorAll('.compare-head-card').length,
      best: [...document.querySelectorAll('.compare-cell[data-best="true"]')]
        .map((el) => `${el.getAttribute('data-row')}:${el.getAttribute('data-sku')}`)
        .sort(),
      ticks: [...document.querySelectorAll('.chart__axis-text[data-axis="y"]')].map((el) =>
        (el.textContent || '').trim()
      ),
      series: document.querySelectorAll('[data-series-id]').length,
      labels: [...document.querySelectorAll('.compare-chart__end-label')].map((el) =>
        (el.textContent || '').trim()
      ),
    }))
    check(`Sintético comparador ${name} · 3 columnas`, audit.cards === 3, `${audit.cards}`)
    check(
      `Sintético comparador ${name} · celdas MEJOR exactas`,
      JSON.stringify(audit.best) === JSON.stringify([...expectedBest].sort()),
      `obtenidas ${audit.best.join(' | ') || 'ninguna'}`
    )
    check(
      `Sintético comparador ${name} · ticks Y únicos`,
      audit.ticks.length >= 4 && unique(audit.ticks),
      audit.ticks.join(' · ')
    )
    check(
      `Sintético comparador ${name} · 3 series con etiqueta final`,
      audit.series === 3 && audit.labels.length === 3,
      `${audit.series} series · ${audit.labels.join(' | ')}`
    )

    await page.locator('.compare-chart-panel .segmented__option').filter({ hasText: 'Base 100' }).click()
    await page.waitForTimeout(350)
    const baseAudit = await page.evaluate(() => ({
      firstValues: [...document.querySelectorAll('[data-series-id]')].map((group) => {
        const path = group.querySelector('.compare-chart__line')
        return path ? path.getAttribute('data-first-value') : null
      }),
      refs: [...document.querySelectorAll('.chart__ref-label')].map((el) =>
        (el.textContent || '').trim()
      ),
      note: (document.querySelector('.compare-chart-panel__note')?.textContent || '')
        .replace(/\s+/g, ' ')
        .trim(),
      ticks: [...document.querySelectorAll('.chart__axis-text[data-axis="y"]')].map((el) =>
        (el.textContent || '').trim()
      ),
    }))
    check(
      `Sintético comparador ${name} · Base 100 empieza en 100`,
      baseAudit.firstValues.length === 3 &&
        baseAudit.firstValues.every((value) => Number(value) === 100),
      baseAudit.firstValues.join(' | ')
    )
    check(
      `Sintético comparador ${name} · referencia 100 y fecha base`,
      baseAudit.refs.includes('Base 100') && /desde el 20 nov/.test(baseAudit.note),
      `${baseAudit.refs.join(' | ')} · ${baseAudit.note}`
    )
    check(
      `Sintético comparador ${name} · ticks de Base 100 únicos`,
      baseAudit.ticks.length >= 4 && unique(baseAudit.ticks),
      baseAudit.ticks.join(' · ')
    )
    check(
      `Sintético comparador ${name} · sin errores de consola`,
      errors.length === 0,
      errors.slice(0, 2).join(' | ')
    )
    await context.close()
  } finally {
    server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/* ------------------------------------------------------------------ */
/* Comprobaciones sintéticas del análisis                             */
/* ------------------------------------------------------------------ */

async function checkSyntheticAnalysis(browser, dataset, name, expectations) {
  section(`Sintético análisis · ${name}`)
  const dir = await buildSyntheticAnalysisSite(dataset)
  const { server, port } = await serveStatic(dir)
  const base = `http://127.0.0.1:${port}${BASE_PATH}`
  try {
    for (const viewport of [
      { width: 1440, height: 900, label: '1440' },
      { width: 390, height: 844, label: '390' },
    ]) {
      const { context, page, errors } = await newPage(browser, viewport)
      await go(page, `${base}#/black-friday`, '.bf-hero')
      await page.waitForTimeout(700)
      const metrics = await measure(page)
      check(
        `Sintético análisis ${name} ${viewport.label} · sin scroll horizontal`,
        metrics.scrollWidth <= viewport.width + 1,
        `${metrics.scrollWidth}px`
      )
      const view = await page.evaluate(() => {
        const text = (selector) =>
          (document.querySelector(selector)?.textContent || '').replace(/\s+/g, ' ').trim()
        const index = document.querySelector('.bf-hero__index')
        const patterns = {}
        for (const option of document.querySelectorAll(
          '.movements__head .segmented__option'
        )) {
          const label = (option.childNodes[0]?.textContent || '').trim()
          const count = option.querySelector('.segmented__count')
          if (label) patterns[label] = Number((count?.textContent || '0').replace(/\D/g, ''))
        }
        return {
          verdictAttr:
            document.querySelector('.bf-hero__lead')?.getAttribute('data-verdict') || '',
          verdictChip: text('.bf-verdict'),
          lead: text('.bf-hero__lead'),
          indexAttr: index?.getAttribute('data-bf-index') ?? null,
          basketAttr:
            document.querySelector('.bf-hero__meta')?.getAttribute('data-bf-basket') ?? null,
          cheaperAttr:
            document
              .querySelector('.bf-hero__splits > div:nth-child(1) strong')
              ?.getAttribute('data-bf-cheaper') ?? null,
          patterns,
        }
      })
      check(
        `Sintético análisis ${name} ${viewport.label} · veredicto derivado de los datos`,
        view.verdictAttr === expectations.verdict &&
          view.verdictChip === expectations.verdict &&
          verdictPhrase(expectations.verdict).test(view.lead),
        `${view.verdictChip} · ${view.lead}`
      )
      check(
        `Sintético análisis ${name} ${viewport.label} · índice derivado de los datos`,
        expectations.index === null
          ? view.indexAttr === null
          : Number(view.indexAttr) === expectations.index,
        `${view.indexAttr}`
      )
      check(
        `Sintético análisis ${name} ${viewport.label} · cesta derivada de los datos`,
        Number(view.basketAttr) === expectations.basket,
        `${view.basketAttr}`
      )
      if (expectations.cheaper !== undefined) {
        check(
          `Sintético análisis ${name} ${viewport.label} · % más baratos derivado de los datos`,
          Number(view.cheaperAttr) === expectations.cheaper,
          `${view.cheaperAttr}`
        )
      }
      if (expectations.patterns) {
        const wrong = Object.entries(expectations.patterns).filter(
          ([label, count]) => view.patterns[label] !== count
        )
        check(
          `Sintético análisis ${name} ${viewport.label} · patrones derivados de los datos`,
          wrong.length === 0,
          JSON.stringify(view.patterns)
        )
      }
      if (expectations.lead) {
        check(
          `Sintético análisis ${name} ${viewport.label} · explicación del veredicto`,
          expectations.lead.test(view.lead),
          view.lead
        )
      }
      if (viewport.width >= 1024) {
        const chart = await chartMetrics(page)
        const indexTicks = await page.evaluate(() => {
          const first = document.querySelector('.chart')
          if (!first) return []
          return [...first.querySelectorAll('.chart__axis-text[data-axis="y"]')].map((el) =>
            (el.textContent || '').trim()
          )
        })
        check(
          `Sintético análisis ${name} · índice ≥4 ticks únicos`,
          chart.hasChart && indexTicks.length >= 4 && unique(indexTicks),
          indexTicks.join(' · ')
        )
      }
      check(
        `Sintético análisis ${name} ${viewport.label} · sin cifras literales de la página real`,
        !(await page.evaluate(() => document.body.innerText)).includes('642')
      )
      check(
        `Sintético análisis ${name} ${viewport.label} · sin errores`,
        errors.length === 0,
        errors.slice(0, 2).join(' | ')
      )
      await context.close()
    }
  } finally {
    server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/* ------------------------------------------------------------------ */
/* Main                                                               */
/* ------------------------------------------------------------------ */

let preview
let browser
try {
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    throw new Error('No existe dist/. Ejecuta `vite build` antes de check-layout.')
  }
  section('Arranque')
  const started = await startPreview()
  preview = started.proc
  console.log(`  vite preview en ${started.url}`)
  browser = await chromium.launch()

  const sku = await checkRealData(browser, started.url)

  await checkSyntheticAnalysis(
    browser,
    buildAnalysisDataset({
      dates: ['2026-11-26', '2026-11-27', '2026-11-30', '2026-12-01'],
      priceFor: (_index, date) => (date === '2026-11-26' ? 100 : 90),
    }),
    '(a) todo −10 % en Black Friday',
    {
      verdict: 'Bajada generalizada',
      index: 90,
      basket: 60,
      cheaper: 100,
      patterns: { 'Rebajas reales': 60, Subieron: 0, 'Subió y luego bajó': 0 },
    }
  )
  await checkSyntheticAnalysis(
    browser,
    buildAnalysisDataset({
      dates: ['2026-11-23', '2026-11-26', '2026-11-27', '2026-11-30'],
      priceFor: (_index, date) => {
        if (date === '2026-11-23') return 100
        if (date === '2026-11-26') return 120
        return 100
      },
    }),
    '(b) subida previa y vuelta a la base',
    {
      verdict: 'Sin cambios apreciables',
      index: 100,
      basket: 60,
      cheaper: 0,
      patterns: { 'Rebajas reales': 0, Subieron: 0, 'Subió y luego bajó': 60 },
    }
  )
  await checkSyntheticAnalysis(
    browser,
    buildAnalysisDataset({
      dates: ['2026-11-26', '2026-11-27', '2026-11-30'],
      priceFor: () => 100,
    }),
    '(c) precios planos',
    {
      verdict: 'Sin cambios apreciables',
      index: 100,
      basket: 60,
      cheaper: 0,
      patterns: { 'Rebajas reales': 0, Subieron: 0, 'Subió y luego bajó': 0 },
    }
  )
  await checkSyntheticAnalysis(
    browser,
    buildAnalysisDataset({
      dates: ['2026-11-26', '2026-11-27'],
      count: 180,
      priceFor: (index, date) => {
        if (index < 120) {
          if (date === '2026-11-27' && index >= 60) return null
          return 100
        }
        return date === '2026-11-27' ? 50 : null
      },
    }),
    '(d) composición cambiante',
    {
      verdict: 'Sin cambios apreciables',
      index: 100,
      basket: 60,
      cheaper: 0,
      patterns: { 'Rebajas reales': 0, Subieron: 0, 'Subió y luego bajó': 0 },
    }
  )
  await checkSyntheticAnalysis(
    browser,
    buildAnalysisDataset({
      dates: ['2026-11-23', '2026-11-26', '2026-11-28'],
      priceFor: () => 100,
    }),
    '(e) sin scrape de Black Friday',
    {
      verdict: 'Datos insuficientes',
      index: null,
      basket: 0,
      lead: /No hay scrape del 2026-11-27/,
    }
  )

  await checkSynthetic(browser, buildOneDay(), '1 día', {
    singlePoint: true,
    minEqualsCurrent: true,
    chart: { expectFuture: false, expectGap: false },
  })
  await checkSynthetic(browser, buildTwoDays(), '2 días', {
    chart: { expectFuture: true, expectGap: false },
  })
  await checkSynthetic(browser, buildFourDays(), '4 días', {
    priceAxis: true,
    chart: { expectFuture: true, expectGap: false },
  })
  await checkSynthetic(browser, buildThirtyDays(), '31 días', {
    milestone: true,
    mobileHistory: true,
    chart: { expectFuture: false, expectGap: true },
  })
  await checkSynthetic(browser, buildOneDay('2026-11-20'), 'obsoleto', {
    singlePoint: true,
    stale: true,
    chart: { expectFuture: false, expectGap: false },
  })

  await checkCompareSynthetic(
    browser,
    buildCompareDataset('ties'),
    '3 PCs con empates',
    [
      'precio:CMP-A',
      'precio:CMP-B',
      'minimo:CMP-A',
      'minimo:CMP-B',
      'ram:CMP-B',
      'ram:CMP-C',
      'ssd:CMP-C',
    ]
  )
  await checkCompareSynthetic(
    browser,
    buildCompareDataset('equal'),
    '3 PCs idénticos',
    []
  )

  console.log(`\nSKU real usado en las fichas: ${sku}`)
} catch (error) {
  failures += 1
  console.error('\nError fatal:', error)
} finally {
  if (browser) await browser.close().catch(() => undefined)
  stopProcess(preview)
}

console.log('\n================ RESUMEN ================')
console.log(`Comprobaciones: ${results.length} · Fallos: ${failures}`)
const failed = results.filter((result) => !result.ok)
if (failed.length) {
  console.log('\nFallos:')
  for (const item of failed) console.log(`  · ${item.name}${item.detail ? ` — ${item.detail}` : ''}`)
}
process.exit(failures ? 1 : 0)
