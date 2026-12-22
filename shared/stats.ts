import { PUNCTUAL_SECONDS } from './delays'
import type { ModeGroup } from './types'

/*
 * Statistics about the delays in all of Germany: what the worker counts with
 * every sweep (worker/src/stats.ts), how it hands it out (GET /api/stats…) and
 * how the app adds it up. Everything is kept as tallies, flat lists of numbers.
 */

/** Vehicle classes as they are counted; U-Bahn, tram and the like together. */
export const STAT_GROUPS = ['longdistance', 'regional', 'suburban', 'city', 'bus', 'coach'] as const
export type StatGroup = (typeof STAT_GROUPS)[number]

const GROUP_OF: Partial<Record<ModeGroup, StatGroup>> = {
  longdistance: 'longdistance',
  regional: 'regional',
  suburban: 'suburban',
  subway: 'city',
  monorail: 'city',
  tram: 'city',
  bus: 'bus',
  coach: 'coach',
}
/** null for vehicles the feed says nothing about. */
export const statGroup = (mode: ModeGroup): StatGroup | null => GROUP_OF[mode] ?? null

/** What the statistics can be narrowed to: one class, or all trains. */
export const STAT_FILTERS = ['trains', ...STAT_GROUPS] as const
export type StatFilter = (typeof STAT_FILTERS)[number]

export const filterGroups = (filter: StatFilter): readonly StatGroup[] =>
  filter === 'trains' ? ['longdistance', 'regional', 'suburban'] : [filter]

/** Buses have far too many lines for a ranking (and every town its own bus 1). */
export const hasLineRanking = (filter: StatFilter) => filter !== 'bus'

/** The last sweep, today, or the last days with today (German time). */
export const STAT_PERIODS = ['now', 'today', 'week', 'month'] as const
export type StatPeriod = (typeof STAT_PERIODS)[number]
export const PERIOD_DAYS: Record<StatPeriod, number> = { now: 1, today: 1, week: 7, month: 30 }

/** Days stay a little longer than the longest period needs them. */
export const STAT_DAYS_KEPT = 31

/* ---- tallies ---- */

/** From how late on (seconds) a measurement also counts in each of the later fields of a tally. */
export const LATE_FROM = [PUNCTUAL_SECONDS, 15 * 60, 30 * 60, 60 * 60] as const
/** measurements, sum of the delays (seconds), at least 6 / 15 / 30 / 60 min late */
export const FULL_FIELDS = 2 + LATE_FROM.length
/** the same without the last three: for places and hours */
export const TALLY_FIELDS = 3
/** measurements and sum only: for the cells of the map */
export const CELL_FIELDS = 2

/** Counts one measurement in the tally that starts at `at`; `fields` long. */
export function count(tally: number[], at: number, fields: number, delay: number) {
  const late = Math.max(0, delay)
  tally[at]++
  tally[at + 1] += late
  for (let i = 2; i < fields; i++) if (late >= LATE_FROM[i - 2]) tally[at + i]++
}

/** One tally per group, side by side. */
export const emptyTallies = (fields: number) => new Array<number>(STAT_GROUPS.length * fields).fill(0)

export function addTally(into: number[], more: readonly number[]) {
  for (let i = 0; i < more.length; i++) into[i] = (into[i] ?? 0) + more[i]
}

/** The groups of a filter added up, from one tally per group side by side. */
export function pick(tallies: readonly number[] | undefined, filter: StatFilter, fields: number): number[] {
  const out = new Array<number>(fields).fill(0)
  if (!tallies) return out
  for (const group of filterGroups(filter)) {
    const at = STAT_GROUPS.indexOf(group) * fields
    for (let i = 0; i < fields; i++) out[i] += tallies[at + i] ?? 0
  }
  return out
}

/* ---- the map ---- */

/** Cells of the map: about 11 × 10 km. */
const CELL_LAT = 0.1
const CELL_LON = 0.15

export const statCell = (lat: number, lon: number) => `${Math.floor(lat / CELL_LAT)}_${Math.floor(lon / CELL_LON)}`

export function cellCenter(cell: string): { lat: number; lon: number } {
  const [lat, lon] = cell.split('_').map(Number)
  return { lat: (lat + 0.5) * CELL_LAT, lon: (lon + 0.5) * CELL_LON }
}

/** The cells around one, nearest first, itself not included. */
export function cellsAround(cell: string): string[] {
  const [lat, lon] = cell.split('_').map(Number)
  const steps = [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [-1, 1], [1, -1], [1, 1]] as const
  return steps.map(([a, b]) => `${lat + a}_${lon + b}`)
}

/* ---- German days ---- */

const berlinDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' })

/** "2026-12-22": the date in Germany. */
export const statDay = (epochSeconds: number) => berlinDate.format(epochSeconds * 1000)

/** The day `n` days before (or after, below 0) another. */
export function daysBefore(day: string, n: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10)
}

/** 0 = Monday */
export const weekdayOf = (day: string) => (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7

/* ---- answers of the API ---- */

/** GET /api/stats?period=…: Germany as a whole and by district, every group on its own. */
export interface GermanyStats {
  period: StatPeriod
  /** epoch seconds of the last sweep, null = nothing measured yet */
  at: number | null
  /** epoch seconds of the first sweep of all */
  since: number | null
  /** one FULL_FIELDS tally per group */
  totals: number[]
  /** per hour of the day (24) one TALLY_FIELDS tally per group; empty for `now` */
  hours: number[][]
  /** the days of the period with measurements, oldest first, each with one TALLY_FIELDS tally per group; empty for `now` */
  days: { day: string; tallies: number[] }[]
  /** district → one TALLY_FIELDS tally per group */
  districts: Record<string, number[]>
}

/** A cell of the map: its name (`statCell`), the district most of it is in, measurements, average delay in seconds. */
export type HeatCell = [cell: string, district: string, count: number, avg: number]

/** GET /api/stats/map?period=…&filter=… */
export interface HeatStats {
  cells: HeatCell[]
}

/** How late a line (a long-distance train: one train number) was in the period. */
export interface LineDelay {
  mode: ModeGroup
  line: string
  /** the districts it was seen in most, at most three */
  places: string[]
  count: number
  /** average delay in seconds, early counts as 0 */
  avg: number
  /** share less than 6 minutes late, 0–1 */
  punctual: number
  /** the most it was late, in seconds */
  max: number
}

/** A vehicle that was under way at the last sweep. */
export interface LateVehicle {
  /** trip id, to follow it live */
  id: string
  mode: ModeGroup
  line: string
  /** seconds late at its next stop */
  delay: number
  next: string
  district: string
}

/** GET /api/stats/lines?period=…&filter=…: for `now` the latest vehicles (latest first), else the lines. */
export type LineStats = { lines: LineDelay[]; vehicles: null } | { lines: null; vehicles: LateVehicle[] }
