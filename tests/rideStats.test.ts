import { describe, expect, it } from 'vitest'
import type { RideRecord } from '../shared/types'
import { niceCeil, rideStats, rideYears, ridesByMonth, ridesInPeriod } from '../app/src/lib/rideStats'

/** Local time, so the months and weekdays do not depend on the time zone the tests run in. */
const at = (year: number, month: number, day: number, hour = 8) => new Date(year, month, day, hour).getTime() / 1000

let next = 0
function ride(startedAt: number, over: Partial<RideRecord> = {}): RideRecord {
  const seconds = over.seconds ?? 1200
  return {
    id: `r${next++}`,
    trip: 'trip',
    line: 'S6',
    mode: 'suburban',
    color: null,
    headsign: 'Essen Hbf',
    from: 'Düsseldorf Hbf',
    to: 'Essen Hbf',
    startedAt,
    endedAt: startedAt + seconds,
    seconds,
    points: Math.floor(seconds / 60),
    depDelay: null,
    arrDelay: null,
    meters: null,
    active: false,
    ...over,
  }
}

// "now" is mid-December 2026; newest first, like the server sends them
const NOW = at(2026, 11, 14, 12)
const rides: RideRecord[] = [
  // Monday 14 December 2026
  ride(at(2026, 11, 14), { arrDelay: 600, meters: 30_000, seconds: 1800 }),
  // Saturday 12 December 2026
  ride(at(2026, 11, 12), { line: 'U79', mode: 'subway', from: 'Duisburg Hbf', to: 'Düsseldorf Hbf', arrDelay: -120, meters: 10_000 }),
  // Monday 2 November 2026
  ride(at(2026, 10, 2), { arrDelay: 240 }),
  // Sunday 10 May 2026
  ride(at(2026, 4, 10), { line: 'ICE 23', mode: 'longdistance', from: 'Köln Hbf', to: 'Frankfurt Hbf', seconds: 4 * 3600, meters: 180_000 }),
  // 20 December 2025: in 2025, and before the last 12 months
  ride(at(2025, 11, 20), { arrDelay: 60 }),
]

describe('ridesInPeriod', () => {
  it('takes the last 12 months up to now', () => {
    expect(ridesInPeriod(rides, { kind: 'recent' }, NOW)).toEqual(rides.slice(0, 4))
  })

  it('takes a calendar year', () => {
    expect(ridesInPeriod(rides, { kind: 'year', year: 2025 }, NOW)).toEqual([rides[4]])
    expect(ridesInPeriod(rides, { kind: 'year', year: 2024 }, NOW)).toEqual([])
  })

  it('lists the years with rides, newest first', () => {
    expect(rideYears(rides)).toEqual([2026, 2025])
    expect(rideYears([])).toEqual([])
  })
})

describe('rideStats', () => {
  const stats = rideStats(rides, { kind: 'recent' }, NOW)

  it('adds up rides, time, distance and points', () => {
    expect(stats).toMatchObject({ rides: 4, seconds: 1800 + 1200 + 1200 + 4 * 3600, meters: 220_000, points: 30 + 20 + 20 + 240 })
  })

  it('averages the delay on arrival over the rides that know it, arriving early counts as on time', () => {
    // 600, 0 (early), 240
    expect(stats.avgDelay).toBe(280)
    expect(stats.delayRides).toBe(3)
    // less than 6 minutes late: 0 and 240, not 600
    expect(stats.punctuality).toBeCloseTo(2 / 3)
  })

  it('has no delay without realtime data', () => {
    const none = rideStats([ride(at(2026, 11, 1))], { kind: 'recent' }, NOW)
    expect(none.avgDelay).toBeNull()
    expect(none.punctuality).toBeNull()
    expect(none.delayRides).toBe(0)
    expect(none.mostDelayed).toBeNull()
  })

  it('has twelve months, oldest first', () => {
    expect(stats.months).toHaveLength(12)
    expect(stats.months[0]).toMatchObject({ year: 2026, month: 0, rides: 0, seconds: 0, avgDelay: null })
    expect(stats.months[4]).toMatchObject({ year: 2026, month: 4, rides: 1, seconds: 4 * 3600, meters: 180_000, avgDelay: null })
    expect(stats.months[10]).toMatchObject({ year: 2026, month: 10, rides: 1, avgDelay: 240 })
    expect(stats.months[11]).toMatchObject({ year: 2026, month: 11, rides: 2, seconds: 3000, meters: 40_000, avgDelay: 300 })

    const year = rideStats(rides, { kind: 'year', year: 2025 }, NOW)
    expect(year.months.map((m) => m.month)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    expect(year.months[11]).toMatchObject({ year: 2025, rides: 1, avgDelay: 60 })
  })

  it('counts vehicle classes, lines, routes and weekdays', () => {
    expect(stats.modes).toEqual([
      { mode: 'suburban', rides: 2, seconds: 3000 },
      { mode: 'subway', rides: 1, seconds: 1200 },
      { mode: 'longdistance', rides: 1, seconds: 4 * 3600 },
    ])
    expect(stats.lines[0]).toEqual({ mode: 'suburban', line: 'S6', rides: 2, seconds: 3000 })
    expect(stats.lines).toHaveLength(3)
    expect(stats.routes[0]).toEqual({ from: 'Düsseldorf Hbf', to: 'Essen Hbf', rides: 2 })
    // Monday first: two Mondays, a Saturday, a Sunday
    expect(stats.weekdays).toEqual([2, 0, 0, 0, 0, 1, 1])
  })

  it('leaves rides without start or end out of the routes', () => {
    const s = rideStats([ride(at(2026, 11, 1), { from: null }), ride(at(2026, 11, 2), { to: null })], { kind: 'recent' }, NOW)
    expect(s.routes).toEqual([])
  })

  it('finds the records', () => {
    expect(stats.longest?.line).toBe('ICE 23')
    expect(stats.farthest?.line).toBe('ICE 23')
    expect(stats.mostDelayed?.arrDelay).toBe(600)
  })

  it('shows at most five lines and routes', () => {
    const many = Array.from({ length: 8 }, (_, i) => ride(at(2026, 11, 1 + i), { line: `${i}`, from: `A${i}`, to: 'B' }))
    const s = rideStats(many, { kind: 'recent' }, NOW)
    expect(s.lines).toHaveLength(5)
    expect(s.routes).toHaveLength(5)
  })
})

describe('rideStats over everything', () => {
  it('takes all rides, the months from the first ride on, and sums up the years', () => {
    expect(ridesInPeriod(rides, { kind: 'all' }, NOW)).toEqual(rides)
    const s = rideStats(rides, { kind: 'all' }, NOW)
    expect(s.rides).toBe(5)
    // December 2025 to December 2026
    expect(s.months).toHaveLength(13)
    expect(s.months[0]).toMatchObject({ year: 2025, month: 11, rides: 1, avgDelay: 60 })
    expect(s.months.at(-1)).toMatchObject({ year: 2026, month: 11, rides: 2 })
    expect(s.years.map((y) => [y.year, y.month, y.rides])).toEqual([
      [2025, null, 1],
      [2026, null, 4],
    ])
    expect(s.years[1]).toMatchObject({ seconds: 1800 + 1200 + 1200 + 4 * 3600, meters: 220_000, avgDelay: 280 })
  })

  it('shows at least the last 12 months', () => {
    const s = rideStats([rides[0]], { kind: 'all' }, NOW)
    expect(s.months).toHaveLength(12)
    expect(s.months[0]).toMatchObject({ year: 2026, month: 0 })
    expect(s.years.map((y) => y.year)).toEqual([2026])
  })

  it('reaches back over years, empty years included', () => {
    const s = rideStats([...rides, ride(at(2022, 2, 5), { arrDelay: 120 })], { kind: 'all' }, NOW)
    // March 2022 to December 2026
    expect(s.months).toHaveLength(10 + 4 * 12)
    expect(s.years.map((y) => [y.year, y.rides])).toEqual([
      [2022, 1],
      [2023, 0],
      [2024, 0],
      [2025, 1],
      [2026, 4],
    ])
    expect(s.years[0].avgDelay).toBe(120)
    expect(s.years[1].avgDelay).toBeNull()
  })

  it('also counts a ride the device clock put after now', () => {
    const s = rideStats([ride(at(2027, 1, 1))], { kind: 'all' }, NOW)
    expect(s.rides).toBe(1)
    expect(s.months.at(-1)).toMatchObject({ year: 2027, month: 1, rides: 1 })
  })

  it('has the years of a calendar year or the last 12 months, too', () => {
    expect(rideStats(rides, { kind: 'recent' }, NOW).years.map((y) => [y.year, y.rides])).toEqual([[2026, 4]])
    expect(rideStats(rides, { kind: 'year', year: 2025 }, NOW).years.map((y) => [y.year, y.rides])).toEqual([[2025, 1]])
  })
})

describe('ridesByMonth', () => {
  it('groups the rides by the month they started in', () => {
    expect(ridesByMonth(rides).map((g) => [g.year, g.month, g.rides.length])).toEqual([
      [2026, 11, 2],
      [2026, 10, 1],
      [2026, 4, 1],
      [2025, 11, 1],
    ])
  })
})

describe('niceCeil', () => {
  it('rounds up to a value an axis can show', () => {
    expect([0, 0.7, 1, 3, 7, 12, 23, 180, 4100].map((v) => niceCeil(v))).toEqual([1, 1, 1, 5, 10, 20, 25, 200, 5000])
    expect(niceCeil(2.2)).toBe(2.5)
  })

  it('stays with whole numbers for counts', () => {
    expect([0, 0.5, 1, 2, 2.2, 3, 7, 23].map((v) => niceCeil(v, true))).toEqual([1, 1, 1, 2, 5, 5, 10, 25])
  })
})
