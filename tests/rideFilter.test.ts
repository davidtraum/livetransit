import { describe, expect, it } from 'vitest'
import type { RideRecord } from '../shared/types'
import { NO_FILTER, filterRides, isFiltered, isLate, rideModes, type RideFilter } from '../app/src/lib/rideFilter'

/** Local time, so the years do not depend on the time zone the tests run in. */
const at = (year: number, month: number, day: number, hour = 8) => new Date(year, month, day, hour).getTime() / 1000

let next = 0
function ride(startedAt: number, over: Partial<RideRecord> = {}): RideRecord {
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
    endedAt: startedAt + 1200,
    seconds: 1200,
    points: 20,
    depDelay: null,
    arrDelay: null,
    meters: null,
    active: false,
    ...over,
  }
}

const filter = (over: Partial<RideFilter>): RideFilter => ({ ...NO_FILTER, ...over })

describe('filterRides', () => {
  const s6 = ride(at(2026, 11, 3))
  const u79 = ride(at(2026, 5, 1), { line: 'U79', mode: 'subway', from: 'Heinrich-Heine-Allee', to: 'Duisburg Hbf', headsign: 'Duisburg Meiderich Süd' })
  const bus = ride(at(2025, 2, 9), { line: '725', mode: 'bus', from: null, to: null, headsign: 'Köln Hbf', arrDelay: 7 * 60 })
  const ice = ride(at(2025, 0, 2), { line: 'ICE 1012', mode: 'longdistance', from: 'Köln Hbf', to: 'Berlin Hbf', headsign: 'Berlin Ostbahnhof', arrDelay: 5 * 60 })
  const all = [s6, u79, bus, ice]

  it('lets everything through without a filter, in order', () => {
    expect(filterRides(all, NO_FILTER)).toEqual(all)
    expect(isFiltered(NO_FILTER)).toBe(false)
  })

  it('finds the line, the stops and the direction, without minding case or accents', () => {
    expect(filterRides(all, filter({ query: 'u79' }))).toEqual([u79])
    expect(filterRides(all, filter({ query: 'koln' }))).toEqual([bus, ice])
    expect(filterRides(all, filter({ query: 'DUSSELDORF' }))).toEqual([s6])
    // the direction counts too: "Meiderich" is only in the headsign
    expect(filterRides(all, filter({ query: 'meiderich' }))).toEqual([u79])
  })

  it('wants every word, wherever it is', () => {
    expect(filterRides(all, filter({ query: 'hbf köln' }))).toEqual([bus, ice])
    expect(filterRides(all, filter({ query: 'köln berlin' }))).toEqual([ice])
    expect(filterRides(all, filter({ query: '  ice   berlin ' }))).toEqual([ice])
    expect(filterRides(all, filter({ query: 'köln essen' }))).toEqual([])
  })

  it('takes blanks as no text at all', () => {
    expect(filterRides(all, filter({ query: '   ' }))).toEqual(all)
    expect(isFiltered(filter({ query: '  ' }))).toBe(false)
  })

  it('filters by year, vehicle class and late arrival', () => {
    expect(filterRides(all, filter({ year: 2025 }))).toEqual([bus, ice])
    expect(filterRides(all, filter({ year: 2024 }))).toEqual([])
    expect(filterRides(all, filter({ mode: 'subway' }))).toEqual([u79])
    // 5 minutes still count as on time, like in the statistics
    expect(filterRides(all, filter({ late: true }))).toEqual([bus])
    expect(isFiltered(filter({ late: true }))).toBe(true)
  })

  it('combines the filters', () => {
    expect(filterRides(all, filter({ year: 2025, query: 'hbf' }))).toEqual([bus, ice])
    expect(filterRides(all, filter({ year: 2025, query: 'hbf', mode: 'longdistance' }))).toEqual([ice])
    expect(filterRides(all, filter({ year: 2026, late: true }))).toEqual([])
  })
})

describe('isLate', () => {
  it('counts from 6 minutes on, unknown delays never', () => {
    expect(isLate(ride(0, { arrDelay: 6 * 60 }))).toBe(true)
    expect(isLate(ride(0, { arrDelay: 6 * 60 - 1 }))).toBe(false)
    expect(isLate(ride(0, { arrDelay: -120 }))).toBe(false)
    expect(isLate(ride(0, { arrDelay: null }))).toBe(false)
  })
})

describe('rideModes', () => {
  it('lists each vehicle class once, long distance first', () => {
    const rides = [ride(0, { mode: 'bus' }), ride(0, { mode: 'suburban' }), ride(0, { mode: 'bus' }), ride(0, { mode: 'longdistance' })]
    expect(rideModes(rides)).toEqual(['longdistance', 'suburban', 'bus'])
    expect(rideModes([])).toEqual([])
  })
})
