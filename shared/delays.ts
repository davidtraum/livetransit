import { splitLineName } from './lineName'
import type { DelayProfile, ModeGroup, UsualDelay } from './types'

/*
 * Usual delays: how late the vehicles of a line are on average, per weekday and
 * hour. The worker measures every vehicle in Germany every few minutes
 * (worker/src/delays.ts); here is what it and the app share: how a measurement
 * is filed, and what can be said about a time from many of them.
 */

/** Arriving less than this late counts as on time (the same 6 minutes the railways count with). */
export const PUNCTUAL_SECONDS = 6 * 60

/** Fewer measurements than this say nothing about a line. */
export const MIN_MEASUREMENTS = 5
/** Measured for less than this, a single weekday is just one or two dates: all working days together say more. */
const WEEKDAY_FROM_SECONDS = 21 * 86400

/** Areas one profile may cover: the longest runs through Germany stay below. */
export const MAX_DELAY_AREAS = 40

const DAY_HOURS = 24
export const WEEK_SLOTS = 7 * DAY_HOURS

/**
 * Numbers per slot in the flat lists everything is kept in:
 * slot, measurements, sum of the delays (seconds), measurements at least PUNCTUAL_SECONDS late.
 */
export const SLOT_FIELDS = 4

/**
 * Where a measurement belongs: a cell of about 22 × 20 km. Line names repeat all
 * over the country (there is a bus 1 in every other town), so a line only counts
 * together with the area; it also tells the delay near one's stop from the one
 * at the other end of a long run.
 */
export function delayArea(lat: number, lon: number): string {
  return `${Math.floor(lat * 5)}_${Math.floor((lon * 10) / 3)}`
}

const AREA = /^-?\d{1,3}_-?\d{1,3}$/
export const isDelayArea = (s: string) => AREA.test(s)

/** The areas of some places, in their order, each once. */
export function delayAreas(places: readonly { lat: number; lon: number }[]): string[] {
  return [...new Set(places.map((p) => delayArea(p.lat, p.lon)))].slice(0, MAX_DELAY_AREAS)
}

/** How a line is filed: "RE 5", "RE5" and "RE5 (28514)" are the same; null without a name. */
export function delayLine(mode: ModeGroup, line: string): string | null {
  const name = splitLineName(line.trim()).line.replace(/\s+/g, '').toUpperCase()
  return name && name !== '?' ? `${mode}|${name}` : null
}

const berlin = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', weekday: 'short', hour: '2-digit', hourCycle: 'h23' })
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
/** Formatting is slow and a sweep asks tens of thousands of times for the same few hours. */
const slotOfHour = new Map<number, number>()

/** The hour of the week (German time) a moment falls into: 0 = Monday 0:00–0:59 … 167 = Sunday 23:00–23:59. */
export function delaySlot(epochSeconds: number): number {
  const hour = Math.floor(epochSeconds / 3600)
  const known = slotOfHour.get(hour)
  if (known !== undefined) return known
  const parts = berlin.formatToParts(hour * 3_600_000)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  const slot = WEEKDAYS.indexOf(part('weekday')) * DAY_HOURS + Number(part('hour'))
  if (slotOfHour.size > 1000) slotOfHour.clear()
  slotOfHour.set(hour, slot)
  return slot
}

/** Adds one flat list of slots to another; both stay sorted by slot. */
export function addSlots(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    const sa = i < a.length ? a[i] : Infinity
    const sb = j < b.length ? b[j] : Infinity
    if (sa === sb) out.push(sa, a[i + 1] + b[j + 1], a[i + 2] + b[j + 2], a[i + 3] + b[j + 3])
    else if (sa < sb) out.push(sa, a[i + 1], a[i + 2], a[i + 3])
    else out.push(sb, b[j + 1], b[j + 2], b[j + 3])
    if (sa <= sb) i += SLOT_FIELDS
    if (sb <= sa) j += SLOT_FIELDS
  }
  return out
}

/** Average and punctuality of some measurements. */
export interface DelaySummary {
  /** average delay in seconds, early counts as 0 */
  avg: number
  /** share less than 6 minutes late, 0–1 */
  punctual: number
  /** measurements */
  count: number
}

/** Everything measured in the slots `keep` picks; null if that is too little to say something. */
export function summarize(slots: readonly number[], keep: (weekday: number, hour: number) => boolean = () => true): DelaySummary | null {
  let count = 0
  let sum = 0
  let late = 0
  for (let i = 0; i < slots.length; i += SLOT_FIELDS) {
    if (!keep(Math.floor(slots[i] / DAY_HOURS), slots[i] % DAY_HOURS)) continue
    count += slots[i + 1]
    sum += slots[i + 2]
    late += slots[i + 3]
  }
  return count >= MIN_MEASUREMENTS ? { avg: sum / count, punctual: 1 - late / count, count } : null
}

/**
 * What to expect at a time: from the same weekday and hour if that has been
 * measured often enough, else from that hour on working days, on any day, or
 * from everything there is (`basis` says which). null = nothing known.
 */
export function usualDelay({ slots, since }: Pick<DelayProfile, 'slots' | 'since'>, at: number): UsualDelay | null {
  const slot = delaySlot(at)
  const weekday = Math.floor(slot / DAY_HOURS)
  const hour = slot % DAY_HOURS
  const pick = (basis: UsualDelay['basis'], keep?: (weekday: number, hour: number) => boolean) => {
    const found = summarize(slots, keep)
    return found && { ...found, basis }
  }
  const working = weekday < 5
  const enoughWeeks = since !== null && at - since >= WEEKDAY_FROM_SECONDS
  return (
    // Saturdays and Sundays have a timetable of their own, there is no better group for them
    (enoughWeeks || !working ? pick('weekday', (d, h) => d === weekday && h === hour) : null) ??
    (working ? pick('workdays', (d, h) => d < 5 && h === hour) : null) ??
    pick('hour', (_, h) => h === hour) ??
    pick('all')
  )
}

/** Hour by hour through one weekday (0 = Monday), or through all of them together (null). */
export function hourlyDelays(slots: readonly number[], weekday: number | null): (DelaySummary | null)[] {
  return Array.from({ length: DAY_HOURS }, (_, hour) => summarize(slots, (d, h) => h === hour && (weekday === null || d === weekday)))
}
