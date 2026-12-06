/**
 * Nivel habitual de precio y variación frente a él.
 *
 * El "nivel habitual" es la mediana de hasta 7 observaciones anteriores al
 * último scrape. Se exigen al menos 3 observaciones para que un pico puntual
 * no convierta la vuelta al precio normal en una falsa bajada; si no hay
 * suficientes, se usa el scrape anterior.
 */

export function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function round(value, decimals = 2) {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

/**
 * @param {number[]} series Precios en orden cronológico, incluido el último.
 * @returns {{level: number|null, abs: number|null, pct: number|null}}
 */
export function habitualStats(series) {
  const values = (series || []).filter(
    (value) => value !== null && value !== undefined && Number.isFinite(value)
  )
  if (!values.length) return { level: null, abs: null, pct: null }

  const previous = values.slice(0, -1)
  const window = previous.slice(-7)
  const level = window.length >= 3 ? median(window) : previous.length ? previous[previous.length - 1] : null
  const current = values[values.length - 1]

  if (level === null || level <= 0) return { level, abs: null, pct: null }
  return {
    level: round(level),
    abs: round(current - level),
    pct: round(((current - level) / level) * 100),
  }
}
