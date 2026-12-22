import { PUNCTUAL_SECONDS } from '@shared/delays'
import { ALL_MODE_GROUPS } from '@shared/modes'
import type { ModeGroup, RideRecord } from '@shared/types'
import { normalize } from '@shared/normalize'

/*
 * Filters for the list of all rides ("Fahrten" in the profile): free text,
 * year, vehicle class and late arrivals. Pure functions on the ride list
 * (GET /api/me/rides); years are those of the device's time zone.
 */

export interface RideFilter {
  /** words that all have to turn up in the line, the stops or the direction */
  query: string
  /** null = every year */
  year: number | null
  /** null = every vehicle class */
  mode: ModeGroup | null
  /** only rides that arrived at least 6 minutes late (the same limit the punctuality counts with) */
  late: boolean
}

export const NO_FILTER: RideFilter = { query: '', year: null, mode: null, late: false }

export function isFiltered(filter: RideFilter): boolean {
  return !!normalize(filter.query) || filter.year !== null || filter.mode !== null || filter.late
}

/** Arrived late enough to count as not on time. */
export const isLate = (r: RideRecord) => r.arrDelay !== null && r.arrDelay >= PUNCTUAL_SECONDS

/** Everything the free text is matched against, lower case without accents. */
const searchText = (r: RideRecord) => normalize([r.line, r.from, r.to, r.headsign].filter(Boolean).join('\n'))

/** The rides that pass the filter, in their order (newest first). */
export function filterRides(rides: readonly RideRecord[], filter: RideFilter): RideRecord[] {
  const words = normalize(filter.query).split(/\s+/).filter(Boolean)
  return rides.filter(
    (r) =>
      (filter.year === null || new Date(r.startedAt * 1000).getFullYear() === filter.year) &&
      (filter.mode === null || r.mode === filter.mode) &&
      (!filter.late || isLate(r)) &&
      (!words.length || words.every((w) => searchText(r).includes(w))),
  )
}

/** The vehicle classes of the rides, in the usual order (long distance first). */
export function rideModes(rides: readonly RideRecord[]): ModeGroup[] {
  const used = new Set(rides.map((r) => r.mode))
  return ALL_MODE_GROUPS.filter((m) => used.has(m))
}
