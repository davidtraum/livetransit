import { afterEach, describe, expect, it, vi } from 'vitest'
import { byHour, byWeekday, districtDelays, lateness, leastFor, numbers, ranked, region, regions, stateTally } from '../app/src/lib/germanyStats'
import { HEAT_BOUNDS, HEAT_COLORS, HEAT_HEIGHT, HEAT_WIDTH, heatCenter, heatOf, heatPixels, heatPosition, LATE_COLORS } from '../app/src/lib/heatmap'
import { CITY_DISTRICTS, districtName, districtOfStop, RURAL_DISTRICTS, STATES, stateOf } from '../shared/districts'
import {
  cellCenter,
  daysBefore,
  FULL_FIELDS,
  pick,
  STAT_FILTERS,
  statCell,
  statDay,
  TALLY_FIELDS,
  weekdayOf,
  type GermanyStats,
  type HeatStats,
  type LineStats,
} from '../shared/stats'
import { DelayStats } from '../worker/src/delayStats'
import { GERMANY, Sweep, type DelayStorage } from '../worker/src/delays'
import worker from '../worker/src/index'
import { linesOf, StatsStore, StatsSweep } from '../worker/src/stats'
import { resetUpstreamState, type UpTripSegment } from '../worker/src/upstream'

const at = (iso: string) => Date.parse(iso) / 1000
/** Tuesday, 17:30 in Germany */
const TUESDAY = at('2026-12-22T16:30:00Z')
const DAY = 86400

const STOPS = {
  cologne: { name: 'Köln Hbf', stopId: 'de-DELFI_de:05315:11201', lat: 50.943, lon: 6.958 },
  aachen: { name: 'Aachen Hbf', stopId: 'de-DELFI_de:05334:1008', lat: 50.768, lon: 6.091 },
  duren: { name: 'Düren', stopId: 'de-DELFI_de:05358:9038', lat: 50.809, lon: 6.482 },
  erfurt: { name: 'Erfurt Hbf', stopId: 'de-DELFI_de:16051:3', lat: 50.972, lon: 11.038 },
  vienna: { name: 'Wien', stopId: 'eu-flixbus_2', lat: 48.2, lon: 16.4 },
}
const iso = (s: number) => new Date(s * 1000).toISOString()

let trips = 0
function ride(over: { line?: string; mode?: string; from?: object; to?: object; delay?: number; realTime?: boolean; id?: string; at?: number }): UpTripSegment {
  const due = over.at ?? TUESDAY
  return {
    trips: [{ tripId: over.id ?? `20261222_16:00_de-DELFI_${++trips}`, displayName: over.line ?? 'RE1 (10101)' }],
    mode: over.mode ?? 'REGIONAL_RAIL',
    from: over.from ?? over.to ?? STOPS.cologne,
    to: over.to ?? STOPS.cologne,
    departure: iso(due - 300),
    arrival: iso(due + (over.delay ?? 0)),
    scheduledDeparture: iso(due - 300),
    scheduledArrival: iso(due),
    realTime: over.realTime ?? true,
    polyline: '',
  } as UpTripSegment
}

function memoryStorage() {
  const data = new Map<string, unknown>()
  const storage = {
    data,
    get: async (k: string | string[]) =>
      Array.isArray(k) ? new Map(k.filter((x) => data.has(x)).map((x) => [x, structuredClone(data.get(x))])) : structuredClone(data.get(k)),
    put: async (k: string | Record<string, unknown>, v?: unknown) => {
      for (const [key, value] of typeof k === 'string' ? [[k, v] as const] : Object.entries(k)) data.set(key, structuredClone(value))
    },
    delete: async (keys: string[]) => keys.filter((k) => data.delete(k)).length,
    list: async ({ prefix, limit = Infinity }: { prefix: string; limit?: number }) =>
      new Map([...data].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, limit)),
    transaction: <T>(run: () => Promise<T>) => run(),
  }
  return storage as unknown as DelayStorage & { data: Map<string, unknown> }
}

/** One sweep that found these rides. */
async function count(store: StatsStore, rides: UpTripSegment[], when = TUESDAY, complete = true) {
  const stats = new StatsSweep()
  const sweep = new Sweep(stats)
  sweep.add(rides)
  sweep.finish()
  await store.add(stats, when, complete)
}

describe('districts', () => {
  it('are in the stop ids of the German timetable', () => {
    expect(districtOfStop('de-DELFI_de:05315:11201:2:21')).toBe('05315')
    expect(districtOfStop('de:11000:900003201')).toBe('11000')
    expect(districtOfStop('nl-OpenOV_1')).toBeNull()
    expect(districtOfStop('de-DELFI_de:99999:1')).toBeNull()
    expect(districtOfStop(undefined)).toBeNull()
    expect(districtName('05315')).toBe('Köln')
  })

  it('takes over districts that have been merged', () => {
    expect(districtOfStop('de-DELFI_de:03152:1')).toBe('03159')
    expect(districtOfStop('de-DELFI_de:16056:1')).toBe('16063')
  })

  it('are all there, each in a state', () => {
    const keys = [...Object.keys(CITY_DISTRICTS), ...Object.keys(RURAL_DISTRICTS)]
    expect(new Set(keys).size).toBe(400)
    expect(new Set(keys.map(stateOf))).toEqual(new Set(STATES))
  })
})

describe('days and cells', () => {
  it('goes by the German date', () => {
    expect(statDay(at('2026-12-22T22:59:00Z'))).toBe('2026-12-22')
    expect(statDay(at('2026-12-22T23:01:00Z'))).toBe('2026-12-23')
    expect(daysBefore('2026-03-01', 1)).toBe('2026-02-28')
    // across the change to summer time
    expect(daysBefore('2026-04-01', 7)).toBe('2026-03-25')
    expect(weekdayOf('2026-12-22')).toBe(1)
    expect(weekdayOf('2026-12-27')).toBe(6)
  })

  it('finds the middle of a cell', () => {
    const c = cellCenter(statCell(50.943, 6.958))
    expect(Math.abs(c.lat - 50.943)).toBeLessThanOrEqual(0.05)
    expect(Math.abs(c.lon - 6.958)).toBeLessThanOrEqual(0.075)
  })
})

describe('counting a sweep', () => {
  it('counts by class, hour, district and cell', async () => {
    const store = new StatsStore(memoryStorage())
    await count(store, [
      ride({ delay: 420 }),
      ride({ delay: -60 }),
      ride({ delay: 4000, mode: 'HIGHSPEED_RAIL', line: 'ICE 15' }),
      ride({ delay: 60, mode: 'BUS', line: '1', to: STOPS.aachen }),
      ride({ realTime: false }),
    ])
    const stats = await store.germany('today', TUESDAY)
    expect(stats).toMatchObject({ period: 'today', at: TUESDAY, since: TUESDAY })
    // measurements, seconds, from 6 / 15 / 30 / 60 min on
    expect(pick(stats.totals, 'trains', FULL_FIELDS)).toEqual([3, 4420, 2, 1, 1, 1])
    expect(pick(stats.totals, 'regional', FULL_FIELDS)).toEqual([2, 420, 1, 0, 0, 0])
    expect(pick(stats.totals, 'bus', FULL_FIELDS)).toEqual([1, 60, 0, 0, 0, 0])
    expect(pick(stats.hours[17], 'trains', TALLY_FIELDS)).toEqual([3, 4420, 2])
    expect(pick(stats.hours[16], 'trains', TALLY_FIELDS)).toEqual([0, 0, 0])
    expect(Object.keys(stats.districts).sort()).toEqual(['05315', '05334'])
    expect(stats.days.map((d) => d.day)).toEqual(['2026-12-22'])
    expect((await store.map('today', 'trains', TUESDAY)).cells).toEqual([[statCell(50.943, 6.958), '05315', 3, 1473]])
  })

  it('finds the district of stops without one from the stops around, but only in Germany', async () => {
    const store = new StatsStore(memoryStorage())
    const flix = { ...STOPS.cologne, stopId: 'eu-flixbus_1' }
    await count(store, [
      ride({ realTime: false }),
      ride({ id: '20261222_16:00_eu-flixbus_1', mode: 'COACH', line: 'FlixBus 109', to: flix, delay: 600 }),
      ride({ id: '20261222_16:00_eu-flixbus_2', mode: 'COACH', line: 'FlixBus 200', to: STOPS.vienna, delay: 600 }),
      // a German feed in a cell next to a known one
      ride({ id: '20261222_16:00_de-VBN_1', mode: 'BUS', line: '27', to: { name: 'x', stopId: 'de-VBN_1', lat: 51.03, lon: 6.958 } }),
      ride({ id: '20261222_16:00_nl-OpenOV_1', mode: 'BUS', line: '9', to: { name: 'x', stopId: 'nl-OpenOV_1', lat: 51.03, lon: 6.958 } }),
    ])
    const stats = await store.germany('now', TUESDAY)
    expect(pick(stats.totals, 'coach', FULL_FIELDS)[0]).toBe(1)
    expect(pick(stats.totals, 'bus', FULL_FIELDS)[0]).toBe(1)
    expect(Object.keys(stats.districts)).toEqual(['05315'])
  })

  it('knows the latest vehicles of the last sweep, a coupled long-distance train once', async () => {
    const store = new StatsStore(memoryStorage())
    await count(store, [
      ride({ id: 'a_de-', line: 'RE1 (1)', delay: 300 }),
      ride({ id: 'b', line: 'IC 60403', mode: 'LONG_DISTANCE', delay: 900 }),
      ride({ id: 'c', line: '43N', mode: 'NIGHT_RAIL', delay: 900 }),
      ride({ id: 'd', line: 'S6', mode: 'SUBURBAN', delay: 0 }),
    ])
    const { vehicles, lines } = await store.lines('now', 'trains', TUESDAY)
    expect(lines).toBeNull()
    expect(vehicles).toEqual([
      { id: 'b', mode: 'longdistance', line: 'IC 60403', delay: 900, next: 'Köln Hbf', district: '05315' },
      { id: 'a_de-', mode: 'regional', line: 'RE1', delay: 300, next: 'Köln Hbf', district: '05315' },
    ])
  })

  it('keeps the last full sweep as "now" for a while when parts of Germany are missing', async () => {
    const store = new StatsStore(memoryStorage())
    await count(store, [ride({}), ride({})])
    await count(store, [ride({})], TUESDAY + 600, false)
    expect((await store.germany('now', TUESDAY + 600)).at).toBe(TUESDAY)
    // what was measured counts all the same
    expect(pick((await store.germany('today', TUESDAY + 600)).totals, 'trains', FULL_FIELDS)[0]).toBe(3)
    await count(store, [ride({})], TUESDAY + 1800, false)
    expect((await store.germany('now', TUESDAY + 1800)).at).toBe(TUESDAY + 1800)
  })

  it('adds up days, and drops them after a month', async () => {
    const storage = memoryStorage()
    const store = new StatsStore(storage)
    for (let d = 34; d >= 0; d--) await count(store, [ride({ delay: 60 })], TUESDAY - d * DAY)
    const n = async (period: 'today' | 'week' | 'month') => pick((await store.germany(period, TUESDAY)).totals, 'trains', FULL_FIELDS)[0]
    expect([await n('today'), await n('week'), await n('month')]).toEqual([1, 7, 30])
    expect((await store.germany('week', TUESDAY)).days[0].day).toBe('2026-12-16')
    expect([...storage.data.keys()].filter((k) => k.startsWith('stats:day:'))).toHaveLength(32)
    expect((await store.germany('month', TUESDAY)).since).toBe(TUESDAY - 34 * DAY)
  })

  it('has empty answers before the first sweep', async () => {
    const store = new StatsStore(memoryStorage())
    expect(await store.germany('today', TUESDAY)).toMatchObject({ at: null, since: null, days: [], districts: {} })
    expect(await store.map('now', 'trains', TUESDAY)).toEqual({ cells: [] })
    expect(await store.lines('week', 'trains', TUESDAY)).toEqual({ lines: [], vehicles: null })
  })
})

describe('lines', () => {
  const times = <T>(n: number, make: () => T) => Array.from({ length: n }, make)

  it('tells lines of the same name apart, unless its trains go from one place to the other', async () => {
    const store = new StatsStore(memoryStorage())
    await count(store, [
      ...times(6, () => ride({ line: 'RE1 (1)', to: STOPS.aachen, delay: 600 })),
      ...times(5, () => ride({ line: 'RE 1', to: STOPS.cologne })),
      ...times(8, () => ride({ line: 'RE1', to: STOPS.erfurt })),
      ride({ line: 'RE1', from: STOPS.cologne, to: STOPS.duren }),
      ride({ line: 'RE1', from: STOPS.duren, to: STOPS.aachen, delay: 1200 }),
    ])
    const { lines } = await store.lines('today', 'regional', TUESDAY)
    expect(lines).toHaveLength(2)
    expect(lines?.find((l) => l.places.includes('05334'))).toEqual({
      mode: 'regional',
      line: 'RE1',
      places: ['05334', '05315', '05358'],
      count: 13,
      avg: Math.round(4800 / 13),
      punctual: 0.462,
      max: 1200,
    })
    expect(lines?.find((l) => l.places.includes('16051'))).toMatchObject({ count: 8, avg: 0, punctual: 1 })
  })

  it('takes a long-distance train as one, and leaves out what was hardly seen and buses', async () => {
    const store = new StatsStore(memoryStorage())
    await count(store, [
      ...times(3, () => ride({ line: 'ICE 15', mode: 'HIGHSPEED_RAIL', to: STOPS.cologne })),
      ...times(2, () => ride({ line: 'ICE 15', mode: 'HIGHSPEED_RAIL', to: STOPS.erfurt })),
      ...times(4, () => ride({ line: 'ICE 16', mode: 'HIGHSPEED_RAIL' })),
      ...times(9, () => ride({ line: '1', mode: 'BUS' })),
    ])
    expect((await store.lines('today', 'trains', TUESDAY)).lines).toMatchObject([{ line: 'ICE 15', count: 5, places: ['05315', '16051'] }])
    expect((await store.lines('today', 'bus', TUESDAY)).lines).toEqual([])
  })

  it('follows links over districts the line was not measured in', () => {
    const line = { mode: 'regional' as const, line: 'RE1', in: { '05315': [2, 0, 0, 0], '05334': [1, 60, 0, 60] } } as Parameters<typeof linesOf>[0]
    expect(linesOf(line, { '05315>05358': '2026-12-22', '05334>05358': '2026-12-22' })).toHaveLength(1)
    expect(linesOf(line, {})).toHaveLength(2)
  })
})

describe('in the app', () => {
  // longdistance, regional, suburban, city, bus, coach
  const tallies = (regional: number[], bus = [0, 0, 0]) => [0, 0, 0, ...regional, 0, 0, 0, 0, 0, 0, ...bus, 0, 0, 0]
  const stats: GermanyStats = {
    period: 'today',
    at: TUESDAY,
    since: TUESDAY,
    totals: [],
    hours: Array.from({ length: 24 }, (_, h) => tallies(h === 8 ? [10, 1200, 1] : [0, 0, 0])),
    days: [
      { day: '2026-12-21', tallies: tallies([10, 600, 0]) },
      { day: '2026-12-22', tallies: tallies([10, 1200, 1]) },
    ],
    districts: { '05315': tallies([200, 24000, 20], [500, 0, 0]), '05334': tallies([100, 24000, 40]), '16051': tallies([200, 6000, 2]), '05358': tallies([3, 30, 0]) },
  }

  it('splits all measurements by how late they were', () => {
    expect(lateness([100, 9999, 30, 12, 5, 1])).toEqual([70, 18, 7, 4, 1])
    expect(numbers([4, 480, 1])).toEqual({ count: 4, avg: 120, punctual: 0.75 })
    expect(numbers([4, 480, 1], 5)).toBeNull()
    expect(numbers([0, 0, 0])).toBeNull()
  })

  it('adds up states, and ranks only places with enough measurements', () => {
    expect(leastFor(stats)).toBe(40)
    expect(stateTally(stats, '05', 'trains')).toEqual([303, 48030, 60])
    expect(regions(stats, 'states', 'trains').map((r) => r.key)).toEqual(['05', '16'])
    // Aachen shares its district with the towns around, but is ranked as a city
    const cities = ranked(regions(stats, 'cities', 'trains'), 'delay', 'late')
    expect(cities.map((r) => r.name)).toEqual(['Aachen', 'Köln', 'Erfurt'])
    expect(ranked(cities, 'punctual', 'punctual').map((r) => r.name)).toEqual(['Erfurt', 'Köln', 'Aachen'])
    expect(regions(stats, 'districts', 'trains')).toEqual([expect.objectContaining({ name: 'Städteregion Aachen' })])
    expect(region(stats, '05358', 'trains')).toMatchObject({ name: 'Kreis Düren', count: 3 })
    expect(region(stats, '05334', 'bus')).toBeNull()
    expect(region(stats, '05', 'bus')).toMatchObject({ name: null, count: 500, avg: 0 })
  })

  it('shows the districts on the map as late as they are ranked, those hardly measured close to the average', () => {
    const totals = [0, 0, 0, 0, 0, 0, 500, 50_000, 60, 0, 0, 0]
    const shown = districtDelays({ ...stats, totals }, 'trains', ['05315', '05334', '05358', '05334', '09162', ''])
    // Düren: 3 of the 40 it needs, each 10 s late, the rest as everywhere (100 s)
    expect(Object.fromEntries(shown)).toEqual({ '05315': 120, '05334': 240, '05358': expect.closeTo((3 * 10 + 37 * 100) / 40) })
    // a single train an hour late does not make it the latest
    const one = { ...stats, totals, districts: { ...stats.districts, '05358': tallies([1, 3600, 1]) } }
    expect(districtDelays(one, 'trains', ['05315', '05334', '05358']).get('05358')).toBeLessThan(110)
    // not even where all of Germany is later than the districts with enough of them
    const late = { ...one, totals: totals.map((n, i) => (i === 7 ? n * 10 : n)) }
    expect(districtDelays(late, 'trains', ['05315', '05334', '05358']).get('05358')).toBeLessThan(200)
    // unless hardly any has enough
    expect(districtDelays(one, 'trains', ['05334', '05358']).get('05358')).toBe(3600)
  })

  it('puts whoever has more measurements first where all else is the same', () => {
    const row = (count: number) => ({ count, avg: 0, punctual: 1, max: 0 })
    expect(ranked([row(5), row(50), row(9)], 'delay', 'punctual').map((r) => r.count)).toEqual([50, 9, 5])
    expect(ranked([{ ...row(1), max: 60 }, { ...row(1), max: 600 }], 'max', 'late')[0].max).toBe(600)
  })

  it('knows hours and weekdays', () => {
    expect(byHour(stats, 'trains')[8]).toMatchObject({ avg: 120, punctual: 0.9 })
    expect(byHour(stats, 'trains')[9]).toBeNull()
    expect(byWeekday(stats, 'trains').map((d) => d?.avg ?? null)).toEqual([60, 120, null, null, null, null, null])
  })
})

describe('the heat map', () => {
  /** What the map shows if every cell is a district of its own. */
  const heatWith = (...cells: [cell: string, district: string, count: number, delay: number][]) =>
    heatOf(cells, new Map(cells.map(([, district, , delay]) => [district, delay])))
  /** Red, green and blue in the middle of a cell. */
  const colorAt = (pixels: Uint8ClampedArray, cell: string) => {
    const { lat, lon } = cellCenter(cell)
    const y = (at: number) => Math.log(Math.tan(Math.PI / 4 + (at * Math.PI) / 360))
    const { west, east, south, north } = HEAT_BOUNDS
    const row = Math.floor(((y(north) - y(lat)) / (y(north) - y(south))) * HEAT_HEIGHT)
    const i = (row * HEAT_WIDTH + Math.floor(((lon - west) / (east - west)) * HEAT_WIDTH)) * 4
    return [...pixels.slice(i, i + 3)]
  }

  it('spreads the districts over the scale, up to the latest', () => {
    const delays = new Map(Array.from({ length: 21 }, (_, i) => [String(i), i * i]))
    const { stops } = heatOf([], delays)
    // between what 0, 25, 50, 75, 90 and 100 % of them are below (0, 25, 100, 225, 324, 400) and even steps (0, 80, 160 …)
    expect(stops.map(Math.round)).toEqual([0, 45, 126, 232, 322, 400])
    expect(stops[5]).toBe(400)
    expect(stops.map((s) => heatPosition(s, stops))).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1].map((v) => expect.closeTo(v)))
    expect(heatPosition((stops[1] + stops[2]) / 2, stops)).toBeCloseTo(0.3)
    expect(heatPosition(9999, stops)).toBe(1)
    expect(heatPosition(399, stops)).toBeLessThan(1)
    // the same delay is weaker where others are later
    expect(heatPosition(120, [0, 60, 120, 180, 240, 300])).toBeLessThan(heatPosition(120, [0, 20, 40, 60, 90, 120]))
  })

  it('copes with a scale that hardly goes anywhere', () => {
    expect(heatOf([], new Map()).stops).toEqual([])
    // a single district is the latest one
    expect(heatPosition(90, heatOf([], new Map([['05315', 90]])).stops)).toBe(1)
    // no one is late
    expect(heatPosition(0, [0, 0, 0, 0, 0, 0])).toBe(0)
    // most are on time
    expect(heatPosition(0, [0, 0, 0, 0, 60, 120])).toBe(0)
    expect(heatPosition(30, [0, 0, 0, 0, 60, 120])).toBeCloseTo(0.7)
  })

  it('has the strongest red for the latest district only, however small it is', () => {
    const [row, column] = [510, 60]
    // a city of one cell in the middle of others that are nearly as late or punctual
    const cells = Array.from({ length: 49 }, (_, i): [string, string, number, number] => {
      const [y, x] = [Math.floor(i / 7), i % 7]
      const middle = y === 3 && x === 3
      return [`${row + y}_${column + x}`, middle ? 'latest' : String(i), middle ? 20 : 400, middle ? 600 : (i * 37) % 420]
    })
    const heat = heatWith(...cells)
    for (const theme of ['light', 'dark'] as const) {
      const pixels = heatPixels(heat, theme)
      const strongest = HEAT_COLORS[theme].at(-1)!
      /** how far each cell is from the strongest red, at most in one of red, green and blue */
      const off = cells.map(([cell]) => Math.max(...colorAt(pixels, cell).map((v, c) => Math.abs(v - Number.parseInt(strongest.slice(1 + 2 * c, 3 + 2 * c), 16)))))
      // not to be told apart, unlike all others
      expect(off[24]).toBeLessThan(8)
      expect(Math.min(...off.filter((_, i) => i !== 24))).toBeGreaterThan(24)
    }
  })

  it('gets redder the later it is, in light and dark', () => {
    /** share of red in a color: 1/3 = grey, 1 = pure red */
    const redness = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
      return r / (r + g + b)
    }
    for (const colors of [HEAT_COLORS, LATE_COLORS].flatMap((c) => [c.light, c.dark])) {
      const reds = colors.map(redness)
      expect(reds).toEqual([...reds].sort((a, b) => a - b))
    }
    expect(HEAT_COLORS.light).toHaveLength(6)
    expect(HEAT_COLORS.dark).toHaveLength(6)
    expect(LATE_COLORS.light).toHaveLength(4)
    expect(LATE_COLORS.dark).toHaveLength(4)
  })

  it('colors the places with measurements and leaves the rest of the map alone', () => {
    const cologne = statCell(50.943, 6.958)
    const pixels = heatPixels(heatWith([cologne, '05315', 50, 1800]), 'light')
    expect(pixels).toHaveLength(HEAT_WIDTH * HEAT_HEIGHT * 4)
    let [covered, strongest] = [0, 0]
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i]) covered++
      strongest = Math.max(strongest, pixels[i])
    }
    expect(strongest).toBe(255)
    expect(covered).toBeGreaterThan(500)
    expect(covered).toBeLessThan((HEAT_WIDTH * HEAT_HEIGHT) / 20)
    expect(heatPixels(heatWith(), 'dark').some((v) => v > 0)).toBe(false)
    expect(heatCenter([[cologne, '05315', 50, 1800]])).toEqual(cellCenter(cologne))
    expect(heatCenter([])).toBeNull()
  })

  it('flows from a late place to a punctual one without an edge', () => {
    // about 30 km apart, on one line from west to east
    const [late, punctual] = [statCell(51.05, 9.01), statCell(51.05, 9.46)]
    const pixels = heatPixels(heatWith([late, '06633', 40, 1800], [punctual, '06634', 40, 0]), 'light')
    let steepest = 0
    for (let i = 4; i < pixels.length; i += 4) {
      if (i % (HEAT_WIDTH * 4) === 0 || pixels[i + 3] < 128 || pixels[i - 1] < 128) continue
      steepest = Math.max(steepest, Math.abs(pixels[i + 1] - pixels[i - 3]))
    }
    expect(steepest).toBeGreaterThan(0)
    // green goes from 217 to 29 over the whole scale: that takes at least ten pixels
    expect(steepest).toBeLessThan((217 - 29) / 10)
  })
})

describe('in the worker', () => {
  const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext
  const base = { UPSTREAM_BASE: 'https://upstream.test', USER_AGENT: 'test' }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    resetUpstreamState()
  })

  it('counts with the same sweep as the usual delays and hands out the statistics', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const now = Date.now() / 1000
    const rides = Array.from({ length: 6 }, () => ride({ delay: 240, at: now }))
    const upstream = vi.fn(async () => Response.json(rides))
    vi.stubGlobal('fetch', upstream)
    const stats = new DelayStats({ storage: memoryStorage() } as unknown as DurableObjectState, base as Env)
    const env = { ...base, DELAY_STATS: { idFromName: (n: string) => n, get: () => stats } } as unknown as Env
    const get = (path: string) => worker.fetch(new Request(`https://api.test${path}`) as Parameters<typeof worker.fetch>[0], env, ctx)

    await worker.scheduled({} as ScheduledController, env)
    expect(upstream).toHaveBeenCalledTimes(GERMANY.length)

    const germany = (await (await get('/api/stats?period=today')).json()) as GermanyStats
    // the same trips come with every box, but count once
    expect(pick(germany.totals, 'trains', FULL_FIELDS)).toEqual([6, 1440, 0, 0, 0, 0])
    expect(((await (await get('/api/stats/map?period=now&filter=trains')).json()) as HeatStats).cells).toHaveLength(1)
    expect(((await (await get('/api/stats/lines?period=week&filter=regional')).json()) as LineStats).lines).toMatchObject([{ line: 'RE1', count: 6, avg: 240 }])
    for (const f of STAT_FILTERS) expect((await get(`/api/stats/lines?period=now&filter=${f}`)).status).toBe(200)
  })

  it('turns down what it does not know', async () => {
    for (const q of ['stats', 'stats?period=year', 'stats/map?period=now', 'stats/lines?period=now&filter=ship']) {
      expect((await worker.fetch(new Request(`https://api.test/api/${q}`) as Parameters<typeof worker.fetch>[0], base as Env, ctx)).status, q).toBe(400)
    }
  })
})
