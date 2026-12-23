import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addSlots,
  delayArea,
  delayAreas,
  delayLine,
  delaySlot,
  hourlyDelays,
  isDelayArea,
  MAX_DELAY_AREAS,
  summarize,
  usualDelay,
} from '../shared/delays'
import type { JourneyPlan } from '../shared/types'
import { DelayStats } from '../worker/src/delayStats'
import { DelayStore, delayPeriod, GERMANY, Sweep, sweepGermany, type DelayStorage, type Measurements } from '../worker/src/delays'
import worker from '../worker/src/index'
import { StatsSweep } from '../worker/src/stats'
import { resetUpstreamState, UpstreamError, type UpTripSegment } from '../worker/src/upstream'

const at = (iso: string) => Date.parse(iso) / 1000
/** Tuesday, 17:30 in Germany */
const TUESDAY = at('2026-12-22T16:30:00Z')
const TUESDAY_17 = 1 * 24 + 17
const DAY = 86400

describe('how measurements are filed', () => {
  it('knows a line however the feed writes it, but keeps vehicle classes apart', () => {
    expect(delayLine('regional', 'RE5 (28514)')).toBe('regional|RE5')
    expect(delayLine('regional', ' re 5 ')).toBe('regional|RE5')
    expect(delayLine('bus', '1')).not.toBe(delayLine('tram', '1'))
    expect(delayLine('other', '?')).toBeNull()
    expect(delayLine('bus', ' ')).toBeNull()
  })

  it('sorts by the German hour of the week, in winter and in summer', () => {
    expect(delaySlot(TUESDAY)).toBe(TUESDAY_17)
    // Monday 0:15 in Germany is still Sunday in UTC
    expect(delaySlot(at('2026-07-05T22:15:00Z'))).toBe(0)
    expect(delaySlot(at('2026-12-27T22:59:59Z'))).toBe(167)
  })

  it('puts places close to each other into one area', () => {
    expect(delayArea(50.943, 6.958)).toBe(delayArea(50.941, 6.974))
    expect(delayArea(50.943, 6.958)).not.toBe(delayArea(51.22, 6.794))
    expect(isDelayArea(delayArea(50.943, 6.958))).toBe(true)
    expect(isDelayArea(delayArea(-3.5, -0.2))).toBe(true)
    expect(isDelayArea('254')).toBe(false)
    expect(delayAreas([{ lat: 50.943, lon: 6.958 }, { lat: 50.941, lon: 6.974 }, { lat: 51.22, lon: 6.794 }])).toHaveLength(2)
    expect(delayAreas(Array.from({ length: 100 }, (_, i) => ({ lat: i / 2, lon: 0 })))).toHaveLength(MAX_DELAY_AREAS)
  })

  it('adds lists slot by slot', () => {
    expect(addSlots([1, 2, 300, 0, 5, 1, 60, 0], [0, 1, 0, 0, 5, 2, 800, 1])).toEqual([0, 1, 0, 0, 1, 2, 300, 0, 5, 3, 860, 1])
    expect(addSlots([], [3, 1, 2, 0])).toEqual([3, 1, 2, 0])
  })
})

describe('usualDelay', () => {
  const since = TUESDAY - 60 * DAY
  const wednesday17 = 2 * 24 + 17
  const slots = [TUESDAY_17, 10, 3000, 2, TUESDAY_17 + 1, 10, 600, 0, wednesday17, 10, 600, 0, 5 * 24 + 17, 10, 0, 0]

  it('takes the same weekday and hour when that has been measured for weeks', () => {
    expect(usualDelay({ slots, since }, TUESDAY)).toEqual({ avg: 300, punctual: 0.8, count: 10, basis: 'weekday' })
  })

  it('takes all working days in the first weeks, when a weekday is a single date', () => {
    expect(usualDelay({ slots, since: TUESDAY - 5 * DAY }, TUESDAY)).toEqual({ avg: 180, punctual: 0.9, count: 20, basis: 'workdays' })
  })

  it('falls back to any day, then to everything, and says so', () => {
    // Sunday 17:30, nothing measured on Sundays
    expect(usualDelay({ slots, since }, TUESDAY + 5 * DAY)).toMatchObject({ basis: 'hour', count: 30 })
    expect(usualDelay({ slots, since }, TUESDAY + 5 * 3600)).toMatchObject({ basis: 'all', count: 40 })
  })

  it('says nothing from a handful of measurements', () => {
    expect(usualDelay({ slots: [TUESDAY_17, 4, 1200, 1], since }, TUESDAY)).toBeNull()
    expect(usualDelay({ slots: [], since: null }, TUESDAY)).toBeNull()
  })

  it('goes hour by hour through a day', () => {
    const tuesday = hourlyDelays(slots, 1)
    expect(tuesday).toHaveLength(24)
    expect(tuesday[17]).toMatchObject({ avg: 300 })
    expect(tuesday[18]).toMatchObject({ avg: 60 })
    expect(tuesday[8]).toBeNull()
    expect(hourlyDelays(slots, null)[17]).toMatchObject({ avg: 120, count: 30 })
    expect(summarize(slots)).toMatchObject({ count: 40 })
  })
})

const iso = (s: number) => new Date(s * 1000).toISOString()
const COLOGNE = { lat: 50.943, lon: 6.958 }

function hop(over: { id?: string; line?: string; mode?: string; stopId?: string; delay?: number; realTime?: boolean; lat?: number; lon?: number }): UpTripSegment {
  const place = { name: 'Köln Hbf', lat: over.lat ?? COLOGNE.lat, lon: over.lon ?? COLOGNE.lon, stopId: over.stopId ?? 'de-DELFI_de:05315:11201' }
  return {
    trips: [{ tripId: over.id ?? '20261222_16:00_de-DELFI_1', displayName: over.line ?? 'RE5 (28514)' }],
    mode: over.mode ?? 'REGIONAL_RAIL',
    from: place,
    to: place,
    departure: iso(TUESDAY - 300),
    arrival: iso(TUESDAY + (over.delay ?? 0)),
    scheduledDeparture: iso(TUESDAY - 300),
    scheduledArrival: iso(TUESDAY),
    realTime: over.realTime ?? true,
    polyline: '',
  }
}

const area = delayArea(COLOGNE.lat, COLOGNE.lon)

describe('a sweep', () => {
  it('files the delay at the next stop under area, line and the hour it was due', () => {
    const sweep = new Sweep()
    sweep.add([
      hop({ id: '20261222_16:00_de-DELFI_1', delay: 420 }),
      hop({ id: '20261222_16:30_de-DELFI_2', line: 'RE5 (28516)', delay: 60 }),
      // early is not "negative late"
      hop({ id: '20261222_17:00_de-DELFI_3', line: 'RE 5', delay: -120 }),
    ])
    expect(sweep.finish()).toEqual({ [area]: { 'regional|RE5': [TUESDAY_17, 3, 480, 1] } })
    expect(sweep.count).toBe(3)
    expect(sweep.records).toEqual({ [area]: { 'regional|RE5': { delay: 420, at: TUESDAY, stop: 'Köln Hbf' } } })
  })

  it('counts a trip once, and only with realtime data, a name and a kind we show', () => {
    const sweep = new Sweep()
    sweep.add([hop({ delay: 60 })])
    sweep.add([
      hop({ delay: 60 }),
      hop({ id: '20261222_16:00_de-DELFI_4', realTime: false }),
      hop({ id: '20261222_16:00_de-DELFI_5', line: '' }),
      hop({ id: '20261222_16:00_de-DELFI_6', mode: 'FERRY' }),
    ])
    expect(sweep.finish()).toEqual({ [area]: { 'regional|RE5': [TUESDAY_17, 1, 60, 0] } })
  })

  it('leaves out impossible delays, but believes trains that are hours late', () => {
    const sweep = new Sweep()
    sweep.add([
      hop({ id: 'a_de:', line: '9', mode: 'TRAM', delay: 9840 }),
      hop({ id: 'b', line: 'RB 1', delay: -3000 }),
      hop({ id: 'c', line: 'ICE 28', mode: 'HIGHSPEED_RAIL', delay: 9840 }),
    ])
    expect(sweep.finish()).toEqual({ [area]: { 'longdistance|ICE28': [TUESDAY_17, 1, 9840, 1] } })
  })

  it('takes German feeds without DHIDs and coaches where German stops are, not the neighbours’ lines', () => {
    const vienna = { lat: 48.2, lon: 16.4 }
    const sweep = new Sweep()
    sweep.add([
      hop({ id: '20261222_16:00_eu-flixbus_1', line: 'FlixBus 109', mode: 'COACH', stopId: 'eu-flixbus_dcbac843', delay: 600 }),
      hop({ id: '20261222_16:00_eu-flixbus_2', line: 'FlixBus 200', mode: 'COACH', stopId: 'eu-flixbus_dcbac844', delay: 600, ...vienna }),
      hop({ id: '20261222_16:00_nl-OpenOV_1', line: '1', mode: 'BUS', stopId: 'nl-OpenOV_1', delay: 60 }),
      hop({ id: '20261222_16:00_de-VBN_1', line: '27', mode: 'BUS', stopId: 'de-VBN_000000695573', delay: 60 }),
      hop({ id: '20261222_16:00_de-DELFI_1', realTime: false }),
    ])
    expect(sweep.finish()).toEqual({ [area]: { 'coach|FLIXBUS109': [TUESDAY_17, 1, 600, 1], 'bus|27': [TUESDAY_17, 1, 60, 0] } })
  })

  describe('with the data of a later run filed under an earlier one', () => {
    const NECKARSULM = { name: 'Neckarsulm', stopId: 'de-DELFI_de:08125:912:4:2', lat: 49.19, lon: 9.22 }
    const FRIEDRICHSHALL = { name: 'Bad Friedrichshall Hbf', stopId: 'de-DELFI_de:08125:1913:3:2', lat: 49.23, lon: 9.21 }
    const here = delayArea(FRIEDRICHSHALL.lat, FRIEDRICHSHALL.lon)
    /** Due at Bad Friedrichshall `early` seconds before TUESDAY, but like all of them on the way there from -240 to +60 s. */
    const re8 = (id: string, early: number, over: Partial<UpTripSegment> = {}): UpTripSegment => ({
      ...hop({ id, line: `RE8 (${id})` }),
      from: NECKARSULM,
      to: FRIEDRICHSHALL,
      departure: iso(TUESDAY - 240),
      arrival: iso(TUESDAY + 60),
      scheduledDeparture: iso(TUESDAY - 300 - early),
      scheduledArrival: iso(TUESDAY - early),
      ...over,
    })
    const sweepOf = (rides: UpTripSegment[], known?: ReadonlySet<string>) => {
      const stats = new StatsSweep()
      const sweep = new Sweep(stats, known)
      sweep.add(rides)
      const found = sweep.finish()
      const latest = stats.finish(TUESDAY, stats.where).latest.regional?.map((v) => v.id) ?? []
      return { found, latest, records: sweep.records, mixups: sweep.mixups }
    }

    it('counts only the run it belongs to', () => {
      const { found, latest, records, mixups } = sweepOf([re8('19068', 7140), re8('19072', 0)])
      expect(mixups).toEqual(['19068'])
      expect(latest).toEqual(['19072'])
      expect(found).toEqual({ [here]: { 'regional|RE8': [TUESDAY_17, 1, 60, 0] } })
      expect(records[here]['regional|RE8'].delay).toBe(60)
    })

    it('leaves it out for the rest of its run, also where the times differ', () => {
      const held = re8('19068', 7140, { departure: iso(TUESDAY - 1200) })
      expect(sweepOf([held, re8('19072', 0)]).latest).toEqual(['19068', '19072'])
      expect(sweepOf([held, re8('19072', 0)], new Set(['19068']))).toMatchObject({ latest: ['19072'], mixups: [] })
    })

    it('still believes trains that are late, coupled or meet another one', () => {
      // right ahead of the next one
      expect(sweepOf([re8('1', 3600, { arrival: iso(TUESDAY) }), re8('2', 0)]).mixups).toEqual([])
      // one train in the feed twice
      expect(sweepOf([re8('1', 3600), re8('2', 3600)]).latest).toHaveLength(2)
      // the other direction
      expect(sweepOf([re8('1', 3600), re8('2', 0, { from: { ...NECKARSULM, name: 'Möckmühl', stopId: 'de-DELFI_de:08125:620' } })]).mixups).toEqual([])
      // another line
      expect(sweepOf([re8('1', 3600), re8('2', 0, { trips: [{ tripId: '2', displayName: 'RE80 (2)' }] })]).mixups).toEqual([])
      // the timetable only: no data that could have been mixed up
      expect(sweepOf([re8('1', 3600), re8('2', 0, { realTime: false })]).mixups).toEqual([])
      // buses do catch up with each other
      expect(sweepOf([re8('1', 1800, { mode: 'BUS' }), re8('2', 0, { mode: 'BUS' })]).mixups).toEqual([])
    })
  })

  it('splits a box with too many vehicles', async () => {
    const load = vi.fn(async (b: { north: number; south: number }) => {
      if (load.mock.calls.length === 1) throw new UpstreamError(422, 'too many trips')
      return b.south === GERMANY[1].south ? [hop({})] : []
    })
    const { count, failed } = await sweepGermany(load)
    expect({ count, failed }).toEqual({ count: 1, failed: 0 })
    expect(load).toHaveBeenCalledTimes(GERMANY.length + 4)
  })

  it('goes on after a box that fails, but leaves a busy upstream alone', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const flaky = vi.fn(async () => {
      if (flaky.mock.calls.length === 1) throw new UpstreamError(500, 'oops')
      return []
    })
    expect(await sweepGermany(flaky)).toMatchObject({ failed: 1 })
    expect(flaky).toHaveBeenCalledTimes(GERMANY.length)

    const busy = vi.fn(async () => {
      throw new UpstreamError(429, 'rate limited')
    })
    expect(await sweepGermany(busy)).toMatchObject({ failed: GERMANY.length, count: 0 })
    expect(busy).toHaveBeenCalledTimes(1)
    log.mockRestore()
  })
})

function memoryStorage() {
  const data = new Map<string, unknown>()
  const storage = {
    data,
    writes: 0,
    get: async (k: string | string[]) =>
      Array.isArray(k) ? new Map(k.filter((x) => data.has(x)).map((x) => [x, structuredClone(data.get(x))])) : structuredClone(data.get(k)),
    put: async (k: string | Record<string, unknown>, v?: unknown) => {
      for (const [key, value] of typeof k === 'string' ? [[k, v] as const] : Object.entries(k)) {
        storage.writes++
        data.set(key, structuredClone(value))
      }
    },
    delete: async (keys: string[]) => keys.filter((k) => data.delete(k)).length,
    list: async ({ prefix, limit = Infinity }: { prefix: string; limit?: number }) =>
      new Map([...data].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, limit)),
    transaction: <T>(run: () => Promise<T>) => run(),
  }
  return storage as unknown as DelayStorage & { data: Map<string, unknown>; writes: number }
}

const found = (n: number, sum: number): Measurements => ({ [area]: { 'regional|RE5': [TUESDAY_17, n, sum, 0] } })

describe('DelayStore', () => {
  it('shows the first sweep at once and the next ones an hour later, each counted once', async () => {
    const storage = memoryStorage()
    const store = new DelayStore(storage)
    const sum = async () => (await store.profile('regional', 'RE 5 (1)', [area], TUESDAY)).slots
    expect(await store.profile('regional', 'RE5', [area], TUESDAY)).toEqual({ since: null, slots: [], record: null })

    await store.add(found(5, 500), TUESDAY)
    expect(await sum()).toEqual([TUESDAY_17, 5, 500, 0])
    for (let i = 1; i <= 5; i++) await store.add(found(1, 60), TUESDAY + i * 600)
    expect(await sum()).toEqual([TUESDAY_17, 5, 500, 0])
    await store.add(found(1, 60), TUESDAY + 6 * 600)
    expect(await sum()).toEqual([TUESDAY_17, 11, 860, 0])
    expect([...storage.data.keys()].filter((k) => k.startsWith('pending'))).toEqual([])
    expect(await store.profile('regional', 'RE5', [area], TUESDAY)).toMatchObject({ since: TUESDAY })
    expect(await store.profile('bus', 'RE5', [area], TUESDAY)).toMatchObject({ slots: [] })
  })

  it('remembers for a day which trips have the data of another run', async () => {
    const storage = memoryStorage()
    const store = new DelayStore(storage)
    expect(await store.mixups(TUESDAY)).toEqual(new Set())
    await store.addMixups([], TUESDAY)
    expect(storage.writes).toBe(0)
    await store.addMixups(['19068'], TUESDAY)
    await store.addMixups(['19070'], TUESDAY + 3600)
    expect(await store.mixups(TUESDAY + 3600)).toEqual(new Set(['19068', '19070']))
    expect(await store.mixups(TUESDAY + DAY)).toEqual(new Set(['19070']))
    await store.addMixups(['19072'], TUESDAY + DAY)
    expect(Object.keys(storage.data.get('mixups') as object)).toEqual(['19070', '19072'])
  })

  it('writes nothing when a sweep found nothing', async () => {
    const storage = memoryStorage()
    await new DelayStore(storage).add({}, TUESDAY)
    expect(storage.writes).toBe(0)
  })

  it('counts six blocks of two months, a year at most, and forgets older ones', async () => {
    expect(delayPeriod(at('2026-12-31T12:00:00Z'))).toBe(delayPeriod(at('2026-11-01T12:00:00Z')))
    expect(delayPeriod(at('2027-01-01T12:00:00Z'))).toBe(delayPeriod(TUESDAY) + 1)

    const storage = memoryStorage()
    const store = new DelayStore(storage)
    const hourOf = async (start: number, n: number) => {
      for (let i = 0; i < 6; i++) await store.add(found(n, 0), start + i * 600)
    }
    const measured = async (now: number) => (await store.profile('regional', 'RE5', [area], now)).slots[1]
    await store.add(found(1, 0), TUESDAY)
    await hourOf(TUESDAY + 600, 1)
    for (const month of ['02', '04', '06', '08']) await hourOf(at(`2027-${month}-02T12:00:00Z`), 1)
    const october = at('2027-10-31T12:00:00Z')
    await hourOf(october, 1)
    expect(await measured(october)).toBe(7 + 5 * 6)
    // the first block no longer counts, even before it is deleted
    const november = at('2027-11-02T12:00:00Z')
    expect(await measured(november)).toBe(5 * 6)
    await hourOf(november, 1)
    expect(await measured(november)).toBe(6 * 6)
    expect([...storage.data.keys()].filter((k) => k.startsWith('delays:'))).toHaveLength(6)
  })

  it('remembers the latest a line ever was, longer than the averages', async () => {
    const storage = memoryStorage()
    const store = new DelayStore(storage)
    const late = (delay: number, at: number, stop = 'Köln Hbf', where = area) => ({ [where]: { 'regional|RE5': { delay, at, stop } } })
    const record = async (areas: string[], now: number) => (await store.profile('regional', 'RE5', areas, now)).record
    await store.add(found(1, 3000), TUESDAY, late(3000, TUESDAY))
    expect(await record([area], TUESDAY)).toEqual({ delay: 3000, at: TUESDAY, stop: 'Köln Hbf' })

    // two years on: less late, just as late, and later somewhere else on the run
    const later = TUESDAY + 730 * DAY
    await store.add(found(1, 60), later, late(60, later))
    await store.add(found(1, 3000), later + 600, late(3000, later + 600))
    for (let i = 2; i < 6; i++) await store.add(found(1, 0), later + i * 600, late(4000, later + i * 600, 'Aachen Hbf', '1_1'))
    expect(await record([area], later)).toEqual({ delay: 3000, at: TUESDAY, stop: 'Köln Hbf' })
    expect(await record([area, '1_1'], later)).toEqual({ delay: 4000, at: later + 1200, stop: 'Aachen Hbf' })
    expect(await record(['2_2'], later)).toBeNull()
    expect([...storage.data.keys()].filter((k) => k.startsWith('pending'))).toEqual([])
  })

  it('answers many questions at once', async () => {
    const store = new DelayStore(memoryStorage())
    const question = { mode: 'regional', line: 'RE5 (28514)', area, at: TUESDAY } as const
    expect(await store.usual([question], TUESDAY)).toEqual([null])
    await store.add(found(10, 1200), TUESDAY)
    expect(await store.usual([question, { ...question, line: 'RE1' }, { ...question, area: '1_1' }], TUESDAY)).toEqual([
      { avg: 120, punctual: 1, count: 10, basis: 'workdays', area },
      null,
      null,
    ])
  })
})

describe('in the worker', () => {
  const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext
  const base = { UPSTREAM_BASE: 'https://upstream.test', USER_AGENT: 'test' }

  /** The worker with a real DelayStats on a storage stand-in. */
  function envWithStats() {
    const storage = memoryStorage()
    const stats = new DelayStats({ storage } as unknown as DurableObjectState, base as Env)
    const env = { ...base, DELAY_STATS: { idFromName: (n: string) => n, get: () => stats } } as unknown as Env
    return { env, storage }
  }
  const get = (env: Env, path: string) =>
    worker.fetch(new Request(`https://api.test${path}`) as Parameters<typeof worker.fetch>[0], env, ctx)

  const rides = Array.from({ length: 6 }, (_, i) => hop({ id: `20261222_16:0${i}_de-DELFI_${i}`, delay: 240 }))
  function stubUpstream() {
    const calls: URL[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (u: URL) => {
        calls.push(new URL(u))
        if (!u.pathname.endsWith('/plan')) return Response.json(rides)
        const [ride] = rides
        const leg = { ...ride, tripId: 't', displayName: 'RE5 (1)', startTime: ride.departure, endTime: ride.arrival }
        const to = { ...ride.to, arrival: ride.arrival, scheduledArrival: ride.scheduledArrival }
        const from = { ...ride.from, departure: ride.departure, scheduledDeparture: ride.scheduledDeparture }
        return Response.json({ itineraries: [{ startTime: ride.departure, endTime: ride.arrival, transfers: 0, legs: [{ ...leg, from, to }] }] })
      }),
    )
    return calls
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    resetUpstreamState()
  })

  it('measures on the cron trigger: one moment, all of Germany, and tells plan and line', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const calls = stubUpstream()
    const { env } = envWithStats()
    await worker.scheduled({} as ScheduledController, env)
    expect(calls).toHaveLength(GERMANY.length)
    expect(calls[0].searchParams.get('startTime')).toBe(calls[0].searchParams.get('endTime'))

    const profile = await get(env, `/api/delays?mode=regional&line=RE5&area=${area}`)
    expect(await profile.json()).toMatchObject({ slots: [TUESDAY_17, 6, 6 * 240, 0], record: { delay: 240, at: TUESDAY, stop: 'Köln Hbf' } })

    const plan = (await (await get(env, '/api/plan?from=delays-a&to=delays-b')).json()) as JourneyPlan
    expect(plan.journeys[0].legs[0]).toMatchObject({ usual: { avg: 240, punctual: 1, count: 6, area } })
  })

  it('plans without the statistics when they fail', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    stubUpstream()
    const plan = (await (await get(base as Env, '/api/plan?from=delays-c&to=delays-d')).json()) as JourneyPlan
    expect(plan.journeys[0].legs[0]).not.toHaveProperty('usual')
    expect(log).toHaveBeenCalled()
  })

  it('turns down what is no line or area', async () => {
    const { env } = envWithStats()
    for (const q of ['mode=regional&line=RE5', 'mode=ship&line=1&area=1_1', 'mode=bus&line=&area=1_1', 'mode=bus&line=1&area=x']) {
      expect((await get(env, `/api/delays?${q}`)).status, q).toBe(400)
    }
    const many = Array.from({ length: MAX_DELAY_AREAS + 1 }, (_, i) => `area=${i}_1`).join('&')
    expect((await get(env, `/api/delays?mode=bus&line=1&${many}`)).status).toBe(400)
  })
})
