import events from './events.json'

/** Fechas fijas de la campaña. La base siempre es el primer scrape disponible. */
export const BLACK_FRIDAY = events.blackFriday
export const CYBER_MONDAY = events.cyberMonday
export const CAMPAIGN_LABEL = events.campaignLabel

/** Un scrape pertenece a la campaña si cae entre Black Friday y Cyber Monday. */
export function isCampaignDate(date: string): boolean {
  return date >= BLACK_FRIDAY && date <= CYBER_MONDAY
}

/** Scrapes anteriores a Black Friday. */
export function isPreDate(date: string): boolean {
  return date < BLACK_FRIDAY
}

/** Primer scrape disponible, ordenado por fecha ISO. */
export function baselineOf(dates: string[]): string | null {
  const sorted = [...dates].filter(Boolean).sort()
  return sorted[0] ?? null
}

export function campaignDates(dates: string[]): string[] {
  return [...dates].filter(isCampaignDate).sort()
}
