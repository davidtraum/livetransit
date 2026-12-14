import type { ModeGroup, RideRecord } from '@shared/types'

/*
 * Statistics over the rides of an account: totals, punctuality, months,
 * vehicle classes, lines, routes and records. Pure functions on the ride list
 * (GET /api/me/rides); months and weekdays are those of the device's time zone.
 */

/** Arriving less than this late counts as on time (the same 6 minutes the railways count with). */
export const PUNCTUAL_SECONDS = 6 * 60

/** Which rides the statistics look at: the last 12 months up to now, all of them, or one calendar year. */
export type StatsPeriod = { kind: 'recent' } | { kind: 'all' } | { kind: 'year'; year: number }

/** One month, or one whole year, of the period. */
export interface TimeStats {
  year: number
  /** 0 = January; null = the whole year */
  month: number | null
  rides: number
  seconds: number
  meters: number
  /** average delay at the alighting stop (early counts as 0), null = no ride with realtime data */
  avgDelay: number | null
}

export interface ModeStats {
  mode: ModeGroup
  rides: number
  seconds: number
}

export interface LineStats {
  mode: ModeGroup
  line: string
  rides: number
  seconds: number
}

export interface RouteStats {
  from: string
  to: string
  rides: number
}

export interface RideStats {
  rides: number
  seconds: number
  /** meters of the rides that measured them */
  meters: number
  points: number
  /** average delay at the alighting stop in seconds (early counts as 0); null = no ride with realtime data */
  avgDelay: number | null
  /** rides with a known delay at the alighting stop */
  delayRides: number
  /** share of those that arrived less than 6 minutes late, 0–1 */
  punctuality: number | null
  /** the months of the period, oldest first: 12 for a year or the last 12 months, all since the first ride (at least 12) for everything */
  months: TimeStats[]
  /** the years the months touch, oldest first */
  years: TimeStats[]
  /** most rides first */
  modes: ModeStats[]
  /** most rides first, at most `TOP` */
  lines: LineStats[]
  /** most rides first, at most `TOP`; only rides with a known start and end */
  routes: RouteStats[]
  /** rides per weekday, Monday first */
  weekdays: number[]
  longest: RideRecord | null
  farthest: RideRecord | null
  mostDelayed: RideRecord | null
}

const TOP = 5

/** Delay as it counts for the averages: arriving early is not "negative late". */
const lateness = (r: RideRecord) => (r.arrDelay === null ? null : Math.max(0, r.arrDelay))

const monthIndex = (d: Date) => d.getFullYear() * 12 + d.getMonth()

/**
 * First month of the period and the month after its end, as year * 12 + month.
 * Everything starts with the month of the first ride, but shows at least 12 months.
 */
function periodMonths(period: StatsPeriod, now: number, rides: readonly RideRecord[]): { first: number; end: number } {
  if (period.kind === 'year') return { first: period.year * 12, end: period.year * 12 + 12 }
  const current = monthIndex(new Date(now * 1000))
  if (period.kind === 'recent') return { first: current - 11, end: current + 1 }
  const starts = rides.map((r) => monthIndex(new Date(r.startedAt * 1000)))
  // a ride "from the future" (a device clock that is off) still counts
  return { first: Math.min(current - 11, ...starts), end: Math.max(current, ...starts) + 1 }
}

/** The rides of a period, newest first. */
export function ridesInPeriod(rides: readonly RideRecord[], period: StatsPeriod, now: number): RideRecord[] {
  if (period.kind === 'all') return [...rides]
  const { first, end } = periodMonths(period, now, rides)
  return rides.filter((r) => {
    const m = monthIndex(new Date(r.startedAt * 1000))
    return m >= first && m < end
  })
}

/** Years with rides, newest first. */
export function rideYears(rides: readonly RideRecord[]): number[] {
  return [...new Set(rides.map((r) => new Date(r.startedAt * 1000).getFullYear()))].sort((a, b) => b - a)
}

function average(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
}

function maxBy(rides: readonly RideRecord[], value: (r: RideRecord) => number | null): RideRecord | null {
  let best: RideRecord | null = null
  let bestValue = 0
  for (const r of rides) {
    const v = value(r)
    if (v !== null && v > bestValue) {
      best = r
      bestValue = v
    }
  }
  return best
}

function top<T extends { rides: number }>(groups: Map<string, T>, limit = Infinity): T[] {
  return [...groups.values()].sort((a, b) => b.rides - a.rides).slice(0, limit)
}

/** Rides, time, distance and delay per bucket; `bucketOf` says which bucket a ride belongs to. */
function timeBuckets(
  rides: readonly RideRecord[],
  labels: { year: number; month: number | null }[],
  bucketOf: (start: Date) => number,
): TimeStats[] {
  const buckets: TimeStats[] = labels.map((l) => ({ ...l, rides: 0, seconds: 0, meters: 0, avgDelay: null }))
  const delays: number[][] = labels.map(() => [])
  for (const r of rides) {
    const i = bucketOf(new Date(r.startedAt * 1000))
    const b = buckets[i]
    if (!b) continue
    b.rides++
    b.seconds += r.seconds
    b.meters += r.meters ?? 0
    const delay = lateness(r)
    if (delay !== null) delays[i].push(delay)
  }
  buckets.forEach((b, i) => (b.avgDelay = average(delays[i])))
  return buckets
}

/** Everything the statistics page shows for one period. */
export function rideStats(all: readonly RideRecord[], period: StatsPeriod, now: number): RideStats {
  const rides = ridesInPeriod(all, period, now)
  const { first, end } = periodMonths(period, now, rides)
  const firstYear = Math.floor(first / 12)
  const months = timeBuckets(
    rides,
    Array.from({ length: end - first }, (_, i) => ({ year: Math.floor((first + i) / 12), month: (first + i) % 12 })),
    (start) => monthIndex(start) - first,
  )
  const years = timeBuckets(
    rides,
    Array.from({ length: Math.floor((end - 1) / 12) - firstYear + 1 }, (_, i) => ({ year: firstYear + i, month: null })),
    (start) => start.getFullYear() - firstYear,
  )

  const modes = new Map<ModeGroup, ModeStats>()
  const lines = new Map<string, LineStats>()
  const routes = new Map<string, RouteStats>()
  const weekdays = [0, 0, 0, 0, 0, 0, 0]
  const delays: number[] = []

  for (const r of rides) {
    const start = new Date(r.startedAt * 1000)
    const delay = lateness(r)
    if (delay !== null) delays.push(delay)
    // getDay: 0 = Sunday
    weekdays[(start.getDay() + 6) % 7]++

    const mode = modes.get(r.mode) ?? { mode: r.mode, rides: 0, seconds: 0 }
    modes.set(r.mode, { ...mode, rides: mode.rides + 1, seconds: mode.seconds + r.seconds })
    const lineKey = `${r.mode}|${r.line}`
    const line = lines.get(lineKey) ?? { mode: r.mode, line: r.line, rides: 0, seconds: 0 }
    lines.set(lineKey, { ...line, rides: line.rides + 1, seconds: line.seconds + r.seconds })
    if (r.from && r.to) {
      const routeKey = `${r.from}\n${r.to}`
      const route = routes.get(routeKey) ?? { from: r.from, to: r.to, rides: 0 }
      routes.set(routeKey, { ...route, rides: route.rides + 1 })
    }
  }

  return {
    rides: rides.length,
    seconds: rides.reduce((sum, r) => sum + r.seconds, 0),
    meters: rides.reduce((sum, r) => sum + (r.meters ?? 0), 0),
    points: rides.reduce((sum, r) => sum + r.points, 0),
    avgDelay: average(delays),
    delayRides: delays.length,
    punctuality: delays.length ? delays.filter((d) => d < PUNCTUAL_SECONDS).length / delays.length : null,
    months,
    years,
    modes: top(modes),
    lines: top(lines, TOP),
    routes: top(routes, TOP),
    weekdays,
    longest: maxBy(rides, (r) => r.seconds),
    farthest: maxBy(rides, (r) => r.meters),
    mostDelayed: maxBy(rides, lateness),
  }
}

/** Rides grouped by the month they started in, newest first (the rides come newest first). */
export function ridesByMonth(rides: readonly RideRecord[]): { year: number; month: number; rides: RideRecord[] }[] {
  const groups: { year: number; month: number; rides: RideRecord[] }[] = []
  for (const r of rides) {
    const d = new Date(r.startedAt * 1000)
    const last = groups.at(-1)
    if (last && last.year === d.getFullYear() && last.month === d.getMonth()) last.rides.push(r)
    else groups.push({ year: d.getFullYear(), month: d.getMonth(), rides: [r] })
  }
  return groups
}

/**
 * A round upper end for a value axis: 1, 2, 2.5, 5 or 10 times a power of ten,
 * at least `value`. With `whole`, only whole numbers (for counts: 5, not 2.5).
 */
export function niceCeil(value: number, whole = false): number {
  if (!(value > 0)) return 1
  if (whole && value <= 1) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  const steps = [1, 2, 2.5, 5, 10].filter((s) => !whole || Number.isInteger(s * power))
  const step = steps.find((s) => s * power >= value * (1 - 1e-9)) ?? 10
  return step * power
}
