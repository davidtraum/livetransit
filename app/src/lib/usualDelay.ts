import { hourlyDelays, SLOT_FIELDS, summarize, type DelaySummary } from '@shared/delays'
import type { UsualDelay } from '@shared/types'
import { formatNumber, intlLocale, t } from '@/i18n'

/* Texts and bars for the usual delays of a line (shared/delays.ts); hours and weekdays are German time. */

/** "+4 min", "0 min": rounded, for places with little room. */
export function usualMinutes(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  return minutes > 0 ? t('delay.late', { n: minutes }) : t('time.minutes', { m: 0 })
}

/** "4,2 min": with a decimal below 10 min. */
export function averageMinutes(seconds: number): string {
  const minutes = seconds / 60
  return t('time.minutes', { m: formatNumber(minutes, minutes < 9.95 ? 1 : 0) })
}

export const percent = (share: number) => share.toLocaleString(intlLocale(), { style: 'percent', maximumFractionDigits: 0 })

/** Green, orange or red like the delay chips: from 3 and from 6 minutes on. */
export function usualClass(seconds: number): 'ontime' | 'some' | 'late' {
  return seconds < 180 ? 'ontime' : seconds < 360 ? 'some' : 'late'
}

/** 0 = Monday */
export function weekdayName(weekday: number, width: 'short' | 'long'): string {
  // 1 January 2024 was a Monday
  return new Date(2024, 0, 1 + weekday).toLocaleDateString(intlLocale(), { weekday: width }).replace(/\.$/, '')
}

const clock = (hour: number) => `${String(hour).padStart(2, '0')}:00`
/** "17:00–18:00" */
export const hourRange = (hour: number) => `${clock(hour)}–${clock((hour + 1) % 24)}`

/** What the numbers are from: "Dienstag, 17:00–18:00", "Montag bis Freitag, 17:00–18:00", … */
export function basisText(basis: UsualDelay['basis'], slot: number): string {
  const time = hourRange(slot % 24)
  switch (basis) {
    case 'weekday':
      return t('usual.basis.weekday', { day: weekdayName(Math.floor(slot / 24), 'long'), time })
    case 'workdays':
      return t('usual.basis.workdays', { time })
    case 'hour':
      return t('usual.basis.hour', { time })
    case 'all':
      return t('usual.basis.all')
  }
}

export interface HourOfDay {
  hour: number
  delay: DelaySummary | null
}

/**
 * The hours of one weekday (null = all together) for the chart: from the first
 * to the last hour the line runs at on any day, so the days can be compared.
 */
export function dayHours(slots: readonly number[], weekday: number | null): HourOfDay[] {
  const runs = Array.from({ length: 24 }, () => false)
  for (let i = 0; i < slots.length; i += SLOT_FIELDS) runs[slots[i] % 24] = true
  const first = runs.indexOf(true)
  if (first < 0) return []
  const last = runs.lastIndexOf(true)
  return hourlyDelays(slots, weekday)
    .map((delay, hour) => ({ hour, delay }))
    .slice(first, last + 1)
}

/** One weekday as a whole (null = all days). */
export const dayDelay = (slots: readonly number[], weekday: number | null) =>
  summarize(slots, weekday === null ? undefined : (d) => d === weekday)
