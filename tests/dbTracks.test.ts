import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stopPlaceDhid } from '../shared/dhid'
import worker from '../worker/src/index'
import {
  boardRequests,
  DbTracks,
  planRequests,
  syncPlanTimes,
  trainNumber,
  tripRequests,
  type BoardsApi,
  type CacheFn,
} from '../worker/src/dbTracks'
import { OpenBoards, OpenBoardsError, parseBoard, resetOpenBoardsState, type BoardKind, type RisBoard } from '../worker/src/openBoards'
import { buildJourneyPlan } from '../worker/src/plan'
import { buildStopBoard } from '../worker/src/stops'
import { resetUpstreamState, type UpItinerary, type UpPlace, type UpPlan, type UpPlanLeg, type UpStopTimes } from '../worker/src/upstream'

const epoch = (iso: string) => Date.parse(iso) / 1000
const toEpochOf = (iso: string | undefined) => Date.parse(iso ?? '') / 1000
const NOW = epoch('2026-12-15T10:00:00Z') // 11:00 in Germany

const KOELN_DHID = 'de:05315:11201'
const KOELN = { name: 'Köln Hbf', lat: 50.94303, lon: 6.958729, stopId: `de-DELFI_${KOELN_DHID}` }
const ANDERNACH = { name: 'Andernach Bahnhof', lat: 50.434544, lon: 7.404839, stopId: 'de-DELFI_de:07137:030039' }

interface EntryOver {
  number: number
  scheduled: string
  platform?: string
  platformSchedule?: string
  eva?: string
  header?: number
  /** best known time and what it is based on (default: the planned time, SCHEDULE) */
  time?: string
  timeType?: 'SCHEDULE' | 'PREVIEW' | 'REAL'
  cancelled?: boolean
}

/** An OpenBoards entry as the schema describes it (only part of the fields). */
function entry(kind: BoardKind, o: EntryOver) {
  return {
    [kind === 'departures' ? 'departureId' : 'arrivalId']: `${o.number}`,
    evaNumber: o.eva ?? '8000207',
    journeyId: `journey-${o.number}`,
    journeyInfo: {
      headerJourneyNumber: o.header ?? o.number,
      headerAdministrationId: '80',
      scheduledStartTime: '2026-12-15T10:16:00+01:00',
      type: 'REGULAR',
      origin: { evaNumber: '8000206' },
      destination: { evaNumber: '8000242' },
      transportAtStart: { journeyNumber: o.header ?? o.number, category: 'RE', type: 'REGIONAL_TRAIN' },
    },
    time: o.time ?? o.scheduled,
    timeSchedule: o.scheduled,
    timeType: o.timeType ?? 'SCHEDULE',
    ...(o.cancelled ? { cancelled: true } : {}),
    ...(o.platform ? { platform: { name: o.platform } } : {}),
    ...(o.platformSchedule ? { platformSchedule: { name: o.platformSchedule } } : {}),
    transport: { journeyNumber: o.number, category: 'RE', categoryInternal: 'RE', journeyDescription: `RE ${o.number}`, type: 'REGIONAL_TRAIN', administrationId: '80' },
  }
}

function board(kind: BoardKind, entries: EntryOver[]): RisBoard {
  return {
    stopPlaces: [
      { evaNumber: '8000207', ifopt: KOELN_DHID },
      { evaNumber: '8073368', ifopt: 'de:05315:11202' },
    ],
    [kind]: entries.map((e) => entry(kind, e)),
  } as RisBoard
}

/** RE5 28514 at Köln Hbf, arriving 11:28 on track 1 A-C. */
const RE5_ARRIVES = { number: 28514, scheduled: '2026-12-15T11:28:00+01:00', platform: '1 A-C', platformSchedule: '1 A-C' }

/** A fake API that, like the real one, answers with the trains of the window asked for. */
function fakeApi(boards: Record<string, RisBoard>) {
  const calls: { kind: BoardKind; dhid: string; start: string; end: string }[] = []
  const api: BoardsApi = {
    board: async (kind, dhid, start, end) => {
      calls.push({ kind, dhid, start: new Date(start * 1000).toISOString(), end: new Date(end * 1000).toISOString() })
      const b = boards[`${kind}|${dhid}`]
      return b ? parseBoard(b, kind, dhid).filter((e) => e.scheduled >= start && e.scheduled < end) : []
    },
  }
  return { api, calls }
}

function memoryCache(): CacheFn {
  const store = new Map<string, string>()
  return async (key, _ttl, produce) => {
    const hit = store.get(key)
    if (hit !== undefined) return hit
    const body = await produce()
    store.set(key, body)
    return body
  }
}

const tracks = (api: BoardsApi) => new DbTracks(api, memoryCache(), () => NOW)

function place(at: { name: string; lat: number; lon: number; stopId?: string }, over: Partial<UpPlace> = {}): UpPlace {
  return { ...at, ...over }
}

function leg(over: Partial<UpPlanLeg> & { from: UpPlace; to: UpPlace }): UpPlanLeg {
  return {
    mode: 'REGIONAL_RAIL',
    tripId: 'trip-re5',
    displayName: 'RE5 (28514)',
    tripShortName: '028514',
    startTime: over.from.departure ?? '',
    endTime: over.to.arrival ?? '',
    ...over,
  }
}

/** RE5 28514 Andernach 10:28 → Köln Hbf 11:28 (German time), 7 min late. */
function re5Plan(): UpPlan {
  const from = place(ANDERNACH, { departure: '2026-12-15T09:28:00Z', scheduledDeparture: '2026-12-15T09:28:00Z' })
  const to = place(KOELN, { arrival: '2026-12-15T10:35:00Z', scheduledArrival: '2026-12-15T10:28:00Z' })
  return { itineraries: [{ startTime: from.departure!, endTime: to.arrival!, transfers: 0, legs: [leg({ from, to })] }] }
}

const arrivalOf = (plan: UpPlan) => {
  const ride = buildJourneyPlan(plan).journeys[0].legs[0]
  return ride.kind === 'transit' ? ride.to : null
}

beforeEach(() => resetOpenBoardsState())

describe('parseBoard', () => {
  it('reads train numbers, planned time and platforms', () => {
    const entries = parseBoard(board('arrivals', [{ ...RE5_ARRIVES, platform: '2', header: 28500 }]), 'arrivals', KOELN_DHID)
    expect(entries).toEqual([
      { numbers: [28514, 28500], scheduled: epoch('2026-12-15T10:28:00Z'), platform: '2', platformSchedule: '1 A-C', here: true, time: null, cancelled: false },
    ])
  })

  it('reads live times (forecast or what happened) and cancellations, but not the timetable as a live time', () => {
    const at = (timeType: 'SCHEDULE' | 'PREVIEW' | 'REAL', cancelled = false) =>
      parseBoard(board('arrivals', [{ ...RE5_ARRIVES, time: '2026-12-15T11:36:00+01:00', timeType, cancelled }]), 'arrivals', KOELN_DHID)[0]
    expect(at('PREVIEW')).toMatchObject({ time: epoch('2026-12-15T10:36:00Z'), cancelled: false })
    expect(at('REAL')).toMatchObject({ time: epoch('2026-12-15T10:36:00Z') })
    expect(at('SCHEDULE')).toMatchObject({ time: null })
    expect(at('PREVIEW', true)).toMatchObject({ cancelled: true })
  })

  it('marks trains at another stop place of the station and drops what it cannot use', () => {
    const b = board('departures', [{ number: 10613, scheduled: '2026-12-15T11:10:00+01:00', eva: '8073368' }])
    b.departures!.push({ timeSchedule: '2026-12-15T11:10:00+01:00' }, { transport: { journeyNumber: 1 } })
    expect(parseBoard(b, 'departures', KOELN_DHID)).toEqual([
      { numbers: [10613], scheduled: epoch('2026-12-15T10:10:00Z'), platform: null, platformSchedule: null, here: false, time: null, cancelled: false },
    ])
    expect(parseBoard({}, 'departures', KOELN_DHID)).toEqual([])
  })
})

describe('stopPlaceDhid', () => {
  it('is the stop place of a station or one of its platforms, from any feed', () => {
    expect(stopPlaceDhid('de-DELFI_de:05315:11201')).toBe('de:05315:11201')
    expect(stopPlaceDhid('de-DELFI_de:07111:010001:72:02')).toBe('de:07111:010001')
    expect(stopPlaceDhid('at-Railway-Current-Reference-Data-2027_de:05315:11201:7:72')).toBe('de:05315:11201')
    expect(stopPlaceDhid('nl-OpenOV_2993267')).toBeNull()
    expect(stopPlaceDhid('de-DELFI_de:05315:11201x')).toBeNull()
    expect(stopPlaceDhid(undefined)).toBeNull()
  })
})

describe('trainNumber', () => {
  it('comes from the trip short name, else from the display name', () => {
    expect(trainNumber('028514', 'RE5 (28514)')).toBe(28514)
    expect(trainNumber('031057', 'S19')).toBe(31057)
    expect(trainNumber(undefined, 'RB48 (17329)')).toBe(17329)
    expect(trainNumber('ICE 557', 'ICE 557')).toBe(557)
    expect(trainNumber(undefined, 'S19')).toBeNull()
    expect(trainNumber('000', null)).toBeNull()
  })
})

describe('DbTracks', () => {
  it('fills in the track of a regional train where it arrives', async () => {
    const { api, calls } = fakeApi({ [`arrivals|${KOELN_DHID}`]: board('arrivals', [RE5_ARRIVES]) })
    const plan = re5Plan()
    expect(await tracks(api).fill(planRequests(plan), 10)).toMatchObject({ requests: 2, stations: 2, entries: 1, matched: 1, filled: 1, errors: [] })
    expect(arrivalOf(plan)).toMatchObject({ name: 'Köln Hbf', track: '1 A-C', trackChanged: false })
    // planned 11:28 is near the end of the window 11:00–11:30, so 11:30–12:00 is asked too (and has the late train)
    expect(calls.filter((c) => c.kind === 'arrivals').map((c) => c.start)).toEqual(['2026-12-15T10:00:00.000Z', '2026-12-15T10:30:00.000Z'])
    expect(calls.find((c) => c.kind === 'departures')).toMatchObject({ dhid: 'de:07137:030039' })
  })

  it('shows a platform other than the planned one as a track change', async () => {
    const { api } = fakeApi({ [`arrivals|${KOELN_DHID}`]: board('arrivals', [{ ...RE5_ARRIVES, platform: '2 D-G' }]) })
    const plan = re5Plan()
    await tracks(api).fill(planRequests(plan), 10)
    expect(arrivalOf(plan)).toMatchObject({ track: '2 D-G', trackChanged: true })
  })

  it('prefers the train at the stop place asked for', async () => {
    const elsewhere = { ...RE5_ARRIVES, platform: '12', platformSchedule: '12', eva: '8073368' }
    const { api } = fakeApi({ [`arrivals|${KOELN_DHID}`]: board('arrivals', [elsewhere, RE5_ARRIVES]) })
    const plan = re5Plan()
    await tracks(api).fill(planRequests(plan), 10)
    expect(arrivalOf(plan)?.track).toBe('1 A-C')
  })

  it('leaves tracks from Transitous alone and fills nothing for other trains or times', async () => {
    const { api, calls } = fakeApi({ [`arrivals|${KOELN_DHID}`]: board('arrivals', [RE5_ARRIVES]) })
    const known = place(KOELN, { scheduledArrival: '2026-12-15T10:28:00Z', track: '4 A-C' })
    const otherTrain = place(KOELN, { scheduledArrival: '2026-12-15T10:28:00Z' })
    const otherTime = place(KOELN, { scheduledArrival: '2026-12-15T10:20:00Z' })
    const ride = (to: UpPlace, over: Partial<UpPlanLeg> = {}) => ({ startTime: '', endTime: '', transfers: 0, legs: [leg({ from: place(ANDERNACH), to, ...over })] })
    const plan: UpPlan = { itineraries: [ride(known), ride(otherTrain, { tripShortName: '028516', displayName: 'RE5 (28516)' }), ride(otherTime)] }
    // the train with a track is still looked up (for live times), its track stays
    expect(await tracks(api).fill(planRequests(plan), 10)).toMatchObject({ requests: 3, entries: 1, matched: 1, filled: 0 })
    expect(known.track).toBe('4 A-C')
    expect(otherTrain.track).toBeUndefined()
    expect(otherTime.track).toBeUndefined()
    // one board per window, shared by both trains
    expect(calls.map((c) => c.start)).toEqual(['2026-12-15T10:00:00.000Z', '2026-12-15T10:30:00.000Z'])
  })

  it('finds a late train in the window of its expected time', async () => {
    const late = { number: 10264, scheduled: '2026-12-15T11:12:00+01:00', platform: '8', platformSchedule: '8' }
    const boards = { [`departures|${KOELN_DHID}`]: board('departures', [late]) }
    // the real API may list it by its expected time, 11:40: the fake lists it in the window of 11:30 only
    const api: BoardsApi = {
      board: async (kind, dhid, start, end) =>
        start === epoch('2026-12-15T10:30:00Z') ? parseBoard(boards[`${kind}|${dhid}`], kind, dhid) : (expect(end - start).toBe(1800), []),
    }
    const dep = place(KOELN, { departure: '2026-12-15T10:40:00Z', scheduledDeparture: '2026-12-15T10:12:00Z' })
    const res: UpStopTimes = {
      place: place(KOELN),
      stopTimes: [{ place: dep, mode: 'REGIONAL_RAIL', realTime: true, tripId: 'rb38', displayName: 'RB38 (10264)', tripShortName: '010264' }],
    }
    await tracks(api).fill(boardRequests(res, 'departures'), 4)
    expect(buildStopBoard('x', 'departures', res, NOW).events[0]).toMatchObject({ track: '8', trackChanged: false })
  })

  it('asks for no more stop places than allowed', async () => {
    const { api, calls } = fakeApi({})
    await tracks(api).fill(planRequests(re5Plan()), 1)
    expect(new Set(calls.map((c) => c.dhid))).toEqual(new Set(['de:07137:030039']))
  })

  it('skips U-Bahn, buses, stops without DHID and stops far in the past or future', async () => {
    const { api, calls } = fakeApi({})
    const at = (iso: string, stopId = KOELN.stopId) => place({ ...KOELN, stopId }, { scheduledDeparture: iso })
    const res: UpStopTimes = {
      place: place(KOELN),
      stopTimes: [
        { place: at('2026-12-15T10:10:00Z'), mode: 'BUS', realTime: false, tripId: 'b', tripShortName: '340042' },
        { place: at('2026-12-15T10:10:00Z'), mode: 'SUBWAY', realTime: false, tripId: 'u', tripShortName: '4711' },
        { place: at('2026-12-15T10:10:00Z', 'nl-OpenOV_2993267'), mode: 'HIGHSPEED_RAIL', realTime: false, tripId: 'ns', tripShortName: '225' },
        { place: at('2026-12-15T06:00:00Z'), mode: 'REGIONAL_RAIL', realTime: false, tripId: 'old', tripShortName: '1234' },
        { place: at('2026-12-17T10:00:00Z'), mode: 'REGIONAL_RAIL', realTime: false, tripId: 'far', tripShortName: '1235' },
      ],
    }
    expect(boardRequests(res, 'departures').map((r) => r.number)).toEqual([1234, 1235])
    expect((await tracks(api).fill(boardRequests(res, 'departures'), 4)).filled).toBe(0)
    expect(calls).toEqual([])
  })

  it('answers without tracks when the API fails', async () => {
    const api: BoardsApi = {
      board: async () => {
        throw new OpenBoardsError(500, 'down')
      },
    }
    const plan = re5Plan()
    const report = await tracks(api).fill(planRequests(plan), 10)
    expect(report).toMatchObject({ filled: 0, errors: ['down'] })
    expect(arrivalOf(plan)?.track).toBeNull()
  })
})

describe('live times from DB', () => {
  const ANDERNACH_DHID = 'de:07137:030039'
  const BONN = { name: 'Bonn Hbf', lat: 50.732, lon: 7.097, stopId: 'de-DELFI_de:05314:61101' }

  it('takes DB\'s forecast on a board, also for a train with a track from Transitous', async () => {
    const ice = { number: 557, scheduled: '2026-12-15T11:12:00+01:00', time: '2026-12-15T11:20:00+01:00', timeType: 'PREVIEW' as const }
    const { api } = fakeApi({ [`departures|${KOELN_DHID}`]: board('departures', [ice]) })
    const dep = place(KOELN, { departure: '2026-12-15T10:12:00Z', scheduledDeparture: '2026-12-15T10:12:00Z', track: '5', scheduledTrack: '5' })
    const res: UpStopTimes = {
      place: place(KOELN),
      stopTimes: [{ place: dep, mode: 'HIGHSPEED_RAIL', realTime: false, tripId: 'ice', displayName: 'ICE 557', tripShortName: '557' }],
    }
    expect(await tracks(api).fill(boardRequests(res, 'departures'), 4)).toMatchObject({ matched: 1, timed: 1, filled: 0 })
    expect(buildStopBoard('x', 'departures', res, NOW).events[0]).toMatchObject({
      time: epoch('2026-12-15T10:20:00Z'),
      scheduled: epoch('2026-12-15T10:12:00Z'),
      realtime: true,
      track: '5',
    })
  })

  it('leaves the times of Transitous alone where DB only has the timetable', async () => {
    const { api } = fakeApi({ [`arrivals|${KOELN_DHID}`]: board('arrivals', [RE5_ARRIVES]) })
    const plan = re5Plan()
    expect(await tracks(api).fill(planRequests(plan), 10)).toMatchObject({ timed: 0 })
    expect(arrivalOf(plan)?.time).toBe(epoch('2026-12-15T10:35:00Z'))
  })

  it('marks a stop DB has as cancelled', async () => {
    const { api } = fakeApi({ [`arrivals|${KOELN_DHID}`]: board('arrivals', [{ ...RE5_ARRIVES, cancelled: true }]) })
    const plan = re5Plan()
    expect(await tracks(api).fill(planRequests(plan), 10)).toMatchObject({ cancelled: 1 })
    expect(arrivalOf(plan)?.cancelled).toBe(true)
  })

  it('moves a connection along: stops in between, the ride, the walk after it and both ends', async () => {
    const { api } = fakeApi({
      [`departures|${ANDERNACH_DHID}`]: board('departures', [
        { number: 28514, scheduled: '2026-12-15T10:28:00+01:00', time: '2026-12-15T10:34:00+01:00', timeType: 'REAL' },
      ]),
      [`arrivals|${KOELN_DHID}`]: board('arrivals', [{ ...RE5_ARRIVES, time: '2026-12-15T11:40:00+01:00', timeType: 'PREVIEW' }]),
    })
    // Transitous: on time at Andernach and Bonn, 7 min late at Köln, then a walk of 5 min
    const from = place(ANDERNACH, { departure: '2026-12-15T09:28:00Z', scheduledDeparture: '2026-12-15T09:28:00Z' })
    const bonn = place(BONN, {
      arrival: '2026-12-15T09:58:00Z',
      scheduledArrival: '2026-12-15T09:58:00Z',
      departure: '2026-12-15T09:59:00Z',
      scheduledDeparture: '2026-12-15T09:59:00Z',
    })
    const to = place(KOELN, { arrival: '2026-12-15T10:35:00Z', scheduledArrival: '2026-12-15T10:28:00Z' })
    const ride = leg({ from, to, intermediateStops: [bonn] })
    const walk: UpPlanLeg = { mode: 'WALK', from: place(KOELN), to: place({ name: 'END', lat: 50.94, lon: 6.96 }), startTime: '2026-12-15T10:35:00Z', endTime: '2026-12-15T10:40:00Z' }
    const plan: UpPlan = { itineraries: [{ startTime: '2026-12-15T09:28:00Z', endTime: '2026-12-15T10:40:00Z', transfers: 0, legs: [ride, walk] }] }

    expect(await tracks(api).fill(planRequests(plan), 10)).toMatchObject({ timed: 2 })
    syncPlanTimes(plan)
    const journey = buildJourneyPlan(plan).journeys[0]
    const [r, w] = journey.legs
    if (r.kind !== 'transit' || w.kind !== 'walk') throw new Error('unexpected legs')
    expect(r.from.time).toBe(epoch('2026-12-15T09:34:00Z'))
    // Bonn: 6 min later, like the departure before it
    expect(r.intermediate[0]).toMatchObject({ time: epoch('2026-12-15T10:04:00Z'), scheduled: epoch('2026-12-15T09:58:00Z') })
    expect(r.to.time).toBe(epoch('2026-12-15T10:40:00Z'))
    expect(r.realtime).toBe(true)
    expect(w).toMatchObject({ dep: epoch('2026-12-15T10:40:00Z'), arr: epoch('2026-12-15T10:45:00Z') })
    expect(journey).toMatchObject({ dep: epoch('2026-12-15T09:34:00Z'), arr: epoch('2026-12-15T10:45:00Z'), scheduledDep: epoch('2026-12-15T09:28:00Z') })
  })

  it('carries a changed delay on to the stops of a run DB has no time for, never leaving early', async () => {
    // S19, 10 min late at every stop for Transitous, 5 min at S7
    const stop = (i: number): UpPlace => {
      const planned = NOW + (i - 2) * 300
      return {
        name: `S${i}`,
        lat: KOELN.lat,
        lon: KOELN.lon,
        stopId: `de-DELFI_de:05315:1120${i}`,
        departure: new Date((planned + (i === 7 ? 300 : 600)) * 1000).toISOString(),
        scheduledDeparture: new Date(planned * 1000).toISOString(),
      }
    }
    const places = Array.from({ length: 10 }, (_, i) => stop(i))
    const run: UpItinerary = {
      legs: [{ mode: 'SUBURBAN', tripId: 's19', displayName: 'S19', tripShortName: '031057', from: places[0], to: places[9], intermediateStops: places.slice(1, 9) }],
    }
    // DB: only 2 min late at S2
    const s19 = { number: 31057, scheduled: '2026-12-15T11:00:00+01:00', time: '2026-12-15T11:02:00+01:00', timeType: 'PREVIEW' as const }
    const { api } = fakeApi({ ['departures|de:05315:11202']: board('departures', [s19]) })
    expect(await tracks(api).fill(tripRequests(run, NOW - 900), 8)).toMatchObject({ timed: 1 })
    const late = (i: number) => (toEpochOf(places[i].departure) - toEpochOf(places[i].scheduledDeparture)) / 60
    expect([0, 1, 2, 3, 6, 7, 8, 9].map(late)).toEqual([10, 10, 2, 2, 2, 0, 2, 2])
  })
})

describe('tripRequests', () => {
  it('asks for the next stops of a run only', () => {
    const stop = (i: number): UpPlace => ({
      name: `S${i}`,
      lat: KOELN.lat,
      lon: KOELN.lon,
      stopId: `de-DELFI_de:05315:1120${i}`,
      departure: new Date((NOW + (i - 2) * 300) * 1000).toISOString(),
      scheduledDeparture: new Date((NOW + (i - 2) * 300) * 1000).toISOString(),
    })
    const places = Array.from({ length: 10 }, (_, i) => stop(i))
    const run: UpItinerary = {
      legs: [{ mode: 'SUBURBAN', tripId: 's19', displayName: 'S19', tripShortName: '031057', from: places[0], to: places[9], intermediateStops: places.slice(1, 9) }],
    }
    const rs = tripRequests(run, NOW)
    expect(rs.map((r) => r.place.name)).toEqual(['S2', 'S3', 'S4', 'S5', 'S6'])
    expect(rs.every((r) => r.number === 31057 && r.kind === 'dep')).toBe(true)
  })
})

describe('OpenBoards', () => {
  const auth = { clientId: 'client', apiKey: 'key' }

  it('posts the board request with the credentials', async () => {
    const seen: { url: string; init?: RequestInit }[] = []
    const fetcher = (async (url: string, init?: RequestInit) => {
      seen.push({ url, init })
      return Response.json(board('arrivals', [RE5_ARRIVES]))
    }) as typeof fetch
    const entries = await new OpenBoards(auth, fetcher).board('arrivals', KOELN_DHID, epoch('2026-12-15T10:00:00Z'), epoch('2026-12-15T10:30:00Z'))
    expect(entries).toHaveLength(1)
    expect(seen[0].url).toBe('https://apis.deutschebahn.com/db-api-marketplace/apis/open-boards/v1/arrivals')
    expect(seen[0].init?.method).toBe('POST')
    expect(seen[0].init?.headers).toMatchObject({ 'DB-Client-ID': 'client', 'DB-Api-Key': 'key', 'content-type': 'application/json' })
    expect(JSON.parse(String(seen[0].init?.body))).toEqual({
      stopPlaceOrStation: { dhids: [KOELN_DHID], boardConfigurations: ['DIRECT'] },
      timeWindow: { timeStart: '2026-12-15T10:00:00Z', timeEnd: '2026-12-15T10:30:00Z' },
      maxEntriesPerTransportType: 50,
      languages: ['deu'],
    })
  })

  it('treats an unknown stop place as empty and stops calling for a while after 429', async () => {
    let calls = 0
    const status = [404, 429]
    const fetcher = (async () => {
      calls++
      return new Response('', { status: status.shift() ?? 200, headers: { 'retry-after': '30' } })
    }) as unknown as typeof fetch
    const api = new OpenBoards(auth, fetcher)
    expect(await api.board('departures', KOELN_DHID, NOW, NOW + 1800)).toEqual([])
    await expect(api.board('departures', KOELN_DHID, NOW, NOW + 1800)).rejects.toMatchObject({ status: 429 })
    await expect(api.board('departures', KOELN_DHID, NOW, NOW + 1800)).rejects.toMatchObject({ status: 429 })
    expect(calls).toBe(2)
  })

  it('reports the problem the API names', async () => {
    const fetcher = (async () =>
      Response.json({ title: 'Unauthorized', detail: 'invalid client id' }, { status: 401 })) as unknown as typeof fetch
    await expect(new OpenBoards(auth, fetcher).board('departures', KOELN_DHID, NOW, NOW + 1800)).rejects.toMatchObject({
      status: 401,
      message: 'open boards 401: invalid client id',
    })
  })
})

describe('/api/plan with DB credentials', () => {
  const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext
  const base = { UPSTREAM_BASE: 'https://upstream.test', USER_AGENT: 'test' }

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    resetUpstreamState()
  })

  async function search(env: Partial<Env>, from: string) {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW * 1000)
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        urls.push(url)
        if (url.startsWith('https://upstream.test/api/v6/plan')) return Response.json(re5Plan())
        if (url.endsWith('/open-boards/v1/arrivals')) {
          const body = JSON.parse(String(init?.body)) as { stopPlaceOrStation: { dhids: string[] } }
          if (body.stopPlaceOrStation.dhids[0] === KOELN_DHID) return Response.json(board('arrivals', [RE5_ARRIVES]))
        }
        return new Response('', { status: 404 })
      }),
    )
    const res = await worker.fetch(
      new Request(`https://api.test/api/plan?from=${from}&to=koeln&time=${NOW}`) as Parameters<typeof worker.fetch>[0],
      { ...base, ...env } as Env,
      ctx,
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as ReturnType<typeof buildJourneyPlan>
    const ride = body.journeys[0].legs[0]
    return { to: ride.kind === 'transit' ? ride.to : null, urls }
  }

  it('fills in the arrival track from DB', async () => {
    const { to, urls } = await search({ DB_CLIENT_ID: 'client', DB_API_KEY: 'key' }, 'andernach-1')
    expect(to).toMatchObject({ name: 'Köln Hbf', track: '1 A-C' })
    expect(urls.some((u) => u.startsWith('https://apis.deutschebahn.com/'))).toBe(true)
  })

  it('does not call DB without credentials', async () => {
    const { to, urls } = await search({}, 'andernach-2')
    expect(to?.track).toBeNull()
    expect(urls.every((u) => u.startsWith('https://upstream.test/'))).toBe(true)
  })
})
