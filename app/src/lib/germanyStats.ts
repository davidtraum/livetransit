import { CITY_DISTRICTS, districtName, REGION_CITIES, RURAL_DISTRICTS, stateOf, STATES, type StateKey } from '@shared/districts'
import { addTally, FULL_FIELDS, pick, TALLY_FIELDS, weekdayOf, type GermanyStats, type StatFilter } from '@shared/stats'

/* Adding up and ranking the statistics about all of Germany (shared/stats.ts); texts and colors are up to the views. */

/** Average and punctuality of some measurements. */
export interface DelayNumbers {
  count: number
  /** average delay in seconds, early counts as 0 */
  avg: number
  /** share less than 6 minutes late, 0–1 */
  punctual: number
}

/** null if there are fewer than `least` measurements. */
export function numbers(tally: readonly number[], least = 1): DelayNumbers | null {
  const [count, sum, late] = tally
  return count >= Math.max(1, least) ? { count, avg: sum / count, punctual: 1 - late / count } : null
}

/** How many were how late, from a FULL_FIELDS tally: on time, from 6, 15, 30 and 60 min on. */
export function lateness(tally: readonly number[]): number[] {
  const [count, , ...from] = tally
  return [count, ...from].map((n, i, all) => n - (all[i + 1] ?? 0))
}

/* ---- regions ---- */

export const REGION_LEVELS = ['states', 'cities', 'districts'] as const
export type RegionLevel = (typeof REGION_LEVELS)[number]

export interface Region extends DelayNumbers {
  /** key of a state (two digits) or a district (five) */
  key: string
  /** null for states: their names are translated */
  name: string | null
  state: StateKey
}

/** A place needs this many measurements to be ranked: one sweep has few, a day has plenty. */
export const leastFor = (stats: Pick<GermanyStats, 'period' | 'days'>) => (stats.period === 'now' ? 5 : 20 * Math.min(Math.max(1, stats.days.length), 5))

const NAMES: Record<Exclude<RegionLevel, 'states'>, Readonly<Record<string, string>>> = {
  cities: { ...CITY_DISTRICTS, ...REGION_CITIES },
  districts: RURAL_DISTRICTS,
}

export function stateTally(stats: GermanyStats, state: string, filter: StatFilter): number[] {
  const sum = new Array<number>(TALLY_FIELDS).fill(0)
  for (const key in stats.districts) if (stateOf(key) === state) addTally(sum, pick(stats.districts[key], filter, TALLY_FIELDS))
  return sum
}

/** Every state, city or rural district with enough measurements, in no particular order. */
export function regions(stats: GermanyStats, level: RegionLevel, filter: StatFilter): Region[] {
  const least = leastFor(stats)
  const out: Region[] = []
  if (level === 'states') {
    for (const key of STATES) {
      const n = numbers(stateTally(stats, key, filter), least)
      if (n) out.push({ ...n, key, name: null, state: key })
    }
    return out
  }
  for (const key in NAMES[level]) {
    const n = numbers(pick(stats.districts[key], filter, TALLY_FIELDS), least)
    if (n) out.push({ ...n, key, name: NAMES[level][key], state: stateOf(key) })
  }
  return out
}

/** A single place, whatever little is known about it; null without measurements. */
export function region(stats: GermanyStats, key: string, filter: StatFilter): Region | null {
  const state = key.length === 2
  const n = numbers(state ? stateTally(stats, key, filter) : pick(stats.districts[key], filter, TALLY_FIELDS))
  return n && { ...n, key, name: state ? null : districtName(key), state: stateOf(key) }
}

/**
 * How late (seconds) each of some districts is shown on the map: as in the rankings, so the latest there is the latest
 * here. With too few measurements for those a single train would decide; the fewer there are, the closer such a
 * district is to the average, and always below the latest one that is ranked.
 */
export function districtDelays(stats: GermanyStats, filter: StatFilter, keys: Iterable<string>): Map<string, number> {
  const found = [...new Set(keys)].flatMap((key) => {
    const n = numbers(pick(stats.districts[key], filter, TALLY_FIELDS))
    return n ? [{ key, ...n }] : []
  })
  const least = leastFor(stats)
  const enough = found.filter((d) => d.count >= least)
  // hardly any is ranked yet, so there is nothing to go by: takes them all as they are
  if (enough.length < 2) return new Map(found.map((d) => [d.key, d.avg]))
  const latest = Math.max(...enough.map((d) => d.avg))
  // where the trains are latest there may be few of them: all of Germany can be later than the districts that are ranked
  const known = enough.reduce((sum, d) => sum + d.avg, 0) / enough.length
  const usual = Math.min(known, numbers(pick(stats.totals, filter, FULL_FIELDS))?.avg ?? known)
  return new Map(
    found.map((d) => {
      const share = Math.min(1, d.count / least)
      return [d.key, share < 1 ? share * Math.min(latest, d.avg) + (1 - share) * usual : d.avg]
    }),
  )
}

/* ---- ranking ---- */

export const SORTS = ['delay', 'punctual', 'max'] as const
export type SortBy = (typeof SORTS)[number]
/** the latest on top, or the most punctual */
export type Order = 'late' | 'punctual'

const lateBy: Record<SortBy, (r: DelayNumbers & { max?: number }) => number> = {
  delay: (r) => r.avg,
  punctual: (r) => 1 - r.punctual,
  max: (r) => r.max ?? 0,
}

/** Sorted; where two are the same by `by`, the other numbers decide, at last who has more measurements. */
export function ranked<T extends DelayNumbers & { max?: number }>(rows: readonly T[], by: SortBy, order: Order): T[] {
  const sign = order === 'late' ? -1 : 1
  const by2: SortBy = by === 'delay' ? 'punctual' : 'delay'
  return [...rows].sort((a, b) => sign * (lateBy[by](a) - lateBy[by](b)) || sign * (lateBy[by2](a) - lateBy[by2](b)) || b.count - a.count)
}

/* ---- charts ---- */

/** Every hour of the day; null where nothing was measured. */
export const byHour = (stats: GermanyStats, filter: StatFilter): (DelayNumbers | null)[] =>
  stats.hours.map((tallies) => numbers(pick(tallies, filter, TALLY_FIELDS)))

export const byDay = (stats: GermanyStats, filter: StatFilter): { day: string; delay: DelayNumbers | null }[] =>
  stats.days.map(({ day, tallies }) => ({ day, delay: numbers(pick(tallies, filter, TALLY_FIELDS)) }))

/** Monday to Sunday. */
export function byWeekday(stats: GermanyStats, filter: StatFilter): (DelayNumbers | null)[] {
  const week = Array.from({ length: 7 }, () => new Array<number>(TALLY_FIELDS).fill(0))
  for (const { day, tallies } of stats.days) addTally(week[weekdayOf(day)], pick(tallies, filter, TALLY_FIELDS))
  return week.map((tally) => numbers(tally))
}
