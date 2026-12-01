const euro0 = new Intl.NumberFormat('es-ES', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
  useGrouping: 'always',
} as unknown as Intl.NumberFormatOptions)

const euro2 = new Intl.NumberFormat('es-ES', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: 'always',
} as unknown as Intl.NumberFormatOptions)

const whole = new Intl.NumberFormat('es-ES', {
  maximumFractionDigits: 0,
  useGrouping: 'always',
} as unknown as Intl.NumberFormatOptions)

const oneDecimal = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

const twoDecimal = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export const MINUS = '\u2212'
/** Espacio fino no separable que exige la interfaz antes del símbolo %. */
export const THIN_SPACE = '\u202f'
export const NBSP = '\u00a0'

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const WEEKDAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

export type PriceMode = 'smart' | 'detalle' | 'kpi'

/**
 * "smart": sin decimales si los céntimos son 0, con dos si no ("1.789 €", "2.048,25 €").
 * "detalle": siempre dos decimales (precio grande de la ficha).
 * "kpi": sin decimales nunca (medianas, mínimos, máximos).
 */
export function formatPrice(
  value: number | null | undefined,
  mode: PriceMode = 'smart'
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (mode === 'detalle') return euro2.format(value)
  if (mode === 'kpi') return euro0.format(value)
  const cents = Math.round(value * 100)
  return cents % 100 === 0 ? euro0.format(cents / 100) : euro2.format(value)
}

/** Separa un precio con céntimos en parte entera y parte decimal (",00 €"). */
export function splitPrice(value: number | null | undefined): { int: string; dec: string } | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null
  const text = euro2.format(value)
  const comma = text.lastIndexOf(',')
  if (comma < 0) return { int: text, dec: '' }
  return { int: text.slice(0, comma), dec: text.slice(comma) }
}

export function formatPrice2(value: number | null | undefined): string {
  return formatPrice(value, 'detalle')
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return whole.format(value)
}

export function formatSignedPrice(
  value: number | null | undefined,
  mode: PriceMode | 0 | 2 = 'smart'
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const sign = value > 0 ? '+' : value < 0 ? MINUS : ''
  const resolved: PriceMode = mode === 2 ? 'detalle' : mode === 0 ? 'smart' : mode
  return `${sign}${formatPrice(Math.abs(value), resolved)}`
}

export type PercentMode = 'auto' | 'signed' | 'abs' | 'share'

/**
 * Único formateador de porcentajes de la web: "−7,7 %" con U+2212 y U+202F.
 *
 * - Solo devuelve "Sin cambios" cuando la variación es exactamente cero (se
 *   comprueba en céntimos si se pasa `abs`).
 * - |%| ≥ 0,1 → un decimal; 0,01 ≤ |%| < 0,1 → dos decimales;
 *   |%| < 0,01 → "<0,01 %" conservando el signo.
 * - mode "share" es para cuotas de reparto: "x,x %" sin signo y "—" si es 0.
 */
export function formatPercent(
  value: number | null | undefined,
  mode: PercentMode = 'auto',
  abs?: number | null
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'

  const absCents =
    abs !== null && abs !== undefined && Number.isFinite(abs)
      ? Math.round(Math.abs(abs) * 100)
      : null
  const isZero = absCents !== null ? absCents === 0 : value === 0

  if (mode === 'share') {
    if (isZero) return '—'
    return `${oneDecimal.format(Math.abs(value))}${THIN_SPACE}%`
  }

  if (isZero) return 'Sin cambios'

  const effective = value !== 0 ? value : (abs ?? 0)
  const sign =
    effective < 0 ? MINUS : mode === 'signed' && effective > 0 ? '+' : ''
  const magnitude = Math.abs(value)

  if (magnitude < 0.01) return `${sign}<0,01${THIN_SPACE}%`
  if (magnitude < 0.1) return `${sign}${twoDecimal.format(magnitude)}${THIN_SPACE}%`
  return `${sign}${oneDecimal.format(magnitude)}${THIN_SPACE}%`
}

/** Cuota de reparto: "12,4 %" sin signo, "—" cuando el valor es 0. */
export function formatShare(value: number | null | undefined): string {
  return formatPercent(value, 'share')
}

/** "−4,6 %" con menos U+2212 y espacio fino no separable antes del símbolo. */
export function formatPct(value: number | null | undefined): string {
  return formatPercent(value, 'auto')
}

export function formatPctAbs(value: number | null | undefined): string {
  return formatPercent(value, 'abs')
}

export function formatSignedPct(value: number | null | undefined): string {
  return formatPercent(value, 'signed')
}

/** "−120 € (−4,6 %)" */
export function formatDelta(
  abs: number | null | undefined,
  pct: number | null | undefined
): string {
  if (abs === null || abs === undefined || !Number.isFinite(abs)) return '—'
  const price = `${formatSignedPrice(abs, 0)}`
  return pct === null || pct === undefined || !Number.isFinite(pct)
    ? price
    : `${price} (${formatPct(pct)})`
}

/** "2.000–2.250 €" */
export function formatPriceRange(from: number, to: number): string {
  return `${whole.format(from)}–${whole.format(to)}${NBSP}€`
}

export function formatRangeValue(from: number, to: number): string {
  return `${whole.format(from)}–${whole.format(to)}${NBSP}€`
}

export function parseISO(iso: string | null | undefined): { y: number; m: number; d: number } | null {
  if (!iso) return null
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return null
  return { y, m, d }
}

/** "26/11/2026" */
export function formatDate(iso: string | null | undefined): string {
  const p = parseISO(iso)
  if (!p) return '—'
  return `${String(p.d).padStart(2, '0')}/${String(p.m).padStart(2, '0')}/${p.y}`
}

/** "26 nov" */
export function formatDayMonth(iso: string | null | undefined): string {
  const p = parseISO(iso)
  if (!p) return '—'
  return `${p.d} ${MONTHS[p.m - 1]}`
}

/** "1 dic 2026" */
export function formatDayMonthYear(iso: string | null | undefined): string {
  const p = parseISO(iso)
  if (!p) return '—'
  return `${p.d} ${MONTHS[p.m - 1]} ${p.y}`
}

/** "26/11" */
export function formatDayMonthNumeric(iso: string | null | undefined): string {
  const p = parseISO(iso)
  if (!p) return '—'
  return `${String(p.d).padStart(2, '0')}/${String(p.m).padStart(2, '0')}`
}

/** "24 al 25 nov" o "30 nov al 1 dic" para los huecos del histórico. */
export function formatGapRange(
  fromIso: string | null | undefined,
  toIso: string | null | undefined
): string {
  const from = parseISO(fromIso)
  const to = parseISO(toIso)
  if (!from || !to) return ''
  if (from.m === to.m) return `${from.d} al ${to.d} ${MONTHS[to.m - 1]}`
  return `${from.d} ${MONTHS[from.m - 1]} al ${to.d} ${MONTHS[to.m - 1]}`
}

/** "jue 26 nov 2026" */
export function formatFullDate(iso: string | null | undefined): string {
  const p = parseISO(iso)
  if (!p) return '—'
  const weekday = WEEKDAYS[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()]
  return `${weekday} ${p.d} ${MONTHS[p.m - 1]} ${p.y}`
}

/** "2026-11-26 09:26:55" → "26/11/2026 09:26" */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const [date, time] = value.split(' ')
  const clock = time ? time.slice(0, 5) : ''
  return clock ? `${formatDate(date)} ${clock}` : formatDate(date)
}

export function formatClock(value: string | null | undefined): string {
  if (!value) return '—'
  const time = value.split(' ')[1]
  return time ? time.slice(0, 5) : '—'
}

export function dayNumber(iso: string): number {
  const p = parseISO(iso)
  if (!p) return NaN
  return Date.UTC(p.y, p.m - 1, p.d) / 86_400_000
}

export function isoFromDay(day: number): string {
  return new Date(Math.round(day) * 86_400_000).toISOString().slice(0, 10)
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round(dayNumber(toIso) - dayNumber(fromIso))
}

export function plural(count: number, singular: string, pluralWord: string): string {
  return count === 1 ? singular : pluralWord
}
