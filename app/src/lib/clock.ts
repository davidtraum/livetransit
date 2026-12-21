import { intlLocale, t } from '@/i18n'

/**
 * Device clocks can be off by minutes, which would put every vehicle in the
 * wrong place. We keep an offset to the server's clock and use it everywhere.
 */
let offsetSeconds = 0

/** Measures the offset against a fresh server timestamp (epoch seconds). */
export async function syncClock(fetchServerTime: () => Promise<number>) {
  const t0 = Date.now()
  const server = await fetchServerTime()
  const t1 = Date.now()
  const offset = server - (t0 + t1) / 2000
  // ignore sub-second noise, only correct clocks that are really off
  offsetSeconds = Math.abs(offset) > 1.5 ? offset : 0
}

export function serverNow(): number {
  return Date.now() / 1000 + offsetSeconds
}

export function formatTime(epochSeconds: number | null | undefined): string {
  if (epochSeconds == null) return '–'
  return new Date(epochSeconds * 1000).toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}

/** "14:32:07" */
export function formatTimeSeconds(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
}

export function delayMinutes(actual: number | null, scheduled: number | null): number | null {
  if (actual == null || scheduled == null) return null
  return Math.round((actual - scheduled) / 60)
}

/** "42 min", "1 h 9 min" */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds / 60))
  if (total < 60) return t('time.minutes', { m: total })
  const h = Math.floor(total / 60)
  const m = total % 60
  return m ? t('time.hoursMinutes', { h, m }) : t('time.hours', { h })
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

/** "Heute", "Morgen", "Sonntag, 13. Dezember" (or the English equivalent) */
export function formatDay(epochSeconds: number, now = serverNow()): string {
  const d = new Date(epochSeconds * 1000)
  const today = new Date(now * 1000)
  if (dayKey(d) === dayKey(today)) return t('time.today')
  const tomorrow = new Date(today)
  tomorrow.setDate(today.getDate() + 1)
  if (dayKey(d) === dayKey(tomorrow)) return t('time.tomorrow')
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (dayKey(d) === dayKey(yesterday)) return t('time.yesterday')
  return d.toLocaleDateString(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' })
}

export function sameDay(a: number, b: number): boolean {
  return dayKey(new Date(a * 1000)) === dayKey(new Date(b * 1000))
}
