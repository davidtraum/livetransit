import type { StationHours } from '@shared/types'

/** Days in a row (0 = Monday) with the same hours. */
export interface HoursSpan {
  first: number
  last: number
  from: string
  to: string
}

/** Groups weekdays with the same hours that follow each other: Mon–Fri 6–22, Sat 7–20. */
export function groupHours(hours: StationHours[]): HoursSpan[] {
  const spans: HoursSpan[] = []
  for (const h of [...hours].sort((a, b) => a.day - b.day)) {
    const last = spans.at(-1)
    if (last && last.last === h.day - 1 && last.from === h.from && last.to === h.to) last.last = h.day
    else spans.push({ first: h.day, last: h.day, from: h.from, to: h.to })
  }
  return spans
}

/** Open the whole day ("00:00"–"24:00" or "23:59"). */
export const allDay = (s: Pick<HoursSpan, 'from' | 'to'>) => s.from === '00:00' && (s.to === '24:00' || s.to === '23:59' || s.to === '00:00')

/** Short weekday name in a locale, 0 = Monday ("Mo", "Mon", "pon.", "lun"). */
export function weekdayName(day: number, locale: string): string {
  // 2024-01-01 was a Monday
  return new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(Date.UTC(2024, 0, 1 + day))
}
