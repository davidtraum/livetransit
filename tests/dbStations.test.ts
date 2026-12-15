import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StationFacilities } from '../shared/types'
import {
  buildFacilities,
  DbStations,
  nearestStation,
  parseEquipment,
  parseHours,
  resetDbStationsState,
  stationServices,
  townOf,
  type StadaStation,
} from '../worker/src/dbStations'
import worker from '../worker/src/index'
import { OpenBoards, resetOpenBoardsState, stadaOf } from '../worker/src/openBoards'
import { resetUpstreamState } from '../worker/src/upstream'

const KOELN_DHID = 'de:05315:11201'
const KOELN_STADA = 3320

/** Köln Hbf as StaDa describes it (only part of the fields). */
const KOELN: StadaStation = {
  number: KOELN_STADA,
  name: 'Köln Hbf',
  mailingAddress: { city: 'Köln', zipcode: '50667', street: 'Trankgasse 11' },
  hasParking: true,
  hasBicycleParking: true,
  hasLocalPublicTransport: true,
  hasPublicFacilities: true,
  hasLockerSystem: true,
  hasTaxiRank: true,
  hasTravelNecessities: true,
  hasSteplessAccess: 'yes',
  hasMobilityService: 'Ja, um Voranmeldung unter 030 65 21 28 88 wird gebeten',
  hasWiFi: true,
  hasTravelCenter: true,
  hasRailwayMission: true,
  hasDBLounge: true,
  hasLostAndFound: true,
  hasCarRental: false,
  DBinformation: {
    availability: {
      monday: { fromTime: '00:00', toTime: '24:00' },
      tuesday: { fromTime: '00:00', toTime: '24:00' },
      wednesday: { fromTime: '00:00', toTime: '24:00' },
      thursday: { fromTime: '00:00', toTime: '24:00' },
      friday: { fromTime: '00:00', toTime: '24:00' },
      saturday: { fromTime: '00:00', toTime: '24:00' },
      sunday: { fromTime: '00:00', toTime: '24:00' },
    },
  },
  localServiceStaff: { availability: { monday: { fromTime: '6:00', toTime: '22:30' }, holiday: { fromTime: '8:00', toTime: '20:00' } } },
  szentrale: { publicPhoneNumber: '0221/1411055' },
  evaNumbers: [{ number: 8000207, isMain: true, geographicCoordinates: { coordinates: [6.958729, 50.943029] } }],
}

const FACILITIES = {
  facilities: [
    { equipmentnumber: 2, type: 'ESCALATOR', description: 'zu Gleis 4/5', state: 'ACTIVE' },
    { equipmentnumber: 3, type: 'ELEVATOR', description: 'zu Gleis 2/3', state: 'ACTIVE' },
    { equipmentnumber: 4, type: 'ELEVATOR', description: 'zu Gleis 10/11', state: 'INACTIVE' },
    { equipmentnumber: 5, type: 'ELEVATOR', state: 'UNKNOWN' },
    { equipmentnumber: 6, type: 'RAMP', state: 'ACTIVE' },
  ],
}

describe('StaDa answers', () => {
  it('lists what the station has, in a fixed order', () => {
    expect(stationServices(KOELN)).toEqual([
      'travelCenter',
      'dbInformation',
      'localServiceStaff',
      'mobilityService',
      'railwayMission',
      'dbLounge',
      'toilets',
      'lockers',
      'travelNecessities',
      'wifi',
      'parking',
      'bicycleParking',
      'taxiRank',
      'localTransport',
      'lostAndFound',
    ])
  })

  it('reads "no" for the mobility service as not offered', () => {
    expect(stationServices({ hasMobilityService: 'no' })).toEqual([])
    expect(stationServices({ hasMobilityService: 'Nein' })).toEqual([])
    expect(stationServices({ hasMobilityService: 'Nur nach Voranmeldung' })).toEqual(['mobilityService'])
  })

  it('reads opening hours per weekday, without holidays', () => {
    expect(parseHours(KOELN.localServiceStaff?.availability)).toEqual([{ day: 0, from: '06:00', to: '22:30' }])
    expect(parseHours(undefined)).toEqual([])
  })

  it('builds the facilities of a station', () => {
    expect(buildFacilities('stop', KOELN, [], 100)).toMatchObject({
      available: true,
      name: 'Köln Hbf',
      address: 'Trankgasse 11, 50667 Köln',
      stepFree: 'yes',
      servicePhone: '0221/1411055',
      equipment: [],
    })
  })

  it('has nothing without a station', () => {
    expect(buildFacilities('stop', null, null, 100)).toMatchObject({ available: false, services: [], equipment: null })
  })
})

describe('FaSta answers', () => {
  it('lists elevators first, those out of order on top, then escalators', () => {
    expect(parseEquipment(FACILITIES)).toEqual([
      { id: '4', kind: 'elevator', description: 'zu Gleis 10/11', state: 'inactive' },
      { id: '5', kind: 'elevator', description: null, state: 'unknown' },
      { id: '3', kind: 'elevator', description: 'zu Gleis 2/3', state: 'active' },
      { id: '2', kind: 'escalator', description: 'zu Gleis 4/5', state: 'active' },
    ])
  })

  it('has none for a station FaSta does not know', () => {
    expect(parseEquipment(null)).toEqual([])
  })
})

describe('finding the station of a stop', () => {
  it('takes the StaDa number of the stop place from a board', () => {
    const board = {
      stopPlaces: [
        { evaNumber: '8000206', ifopt: 'de:07111:010001', stada: '3299' },
        { evaNumber: '8000207', ifopt: KOELN_DHID, stada: String(KOELN_STADA) },
      ],
    }
    expect(stadaOf(board, KOELN_DHID)).toBe(KOELN_STADA)
    expect(stadaOf(board, 'de:01001:1')).toBeNull()
    expect(stadaOf({}, KOELN_DHID)).toBeNull()
  })

  it('searches by the town at the start of the name', () => {
    expect(townOf('Frankfurt (Main) Hauptbahnhof')).toBe('Frankfurt')
    expect(townOf('Köln Messe/Deutz')).toBe('Köln')
    expect(townOf('St. Ingbert')).toBe('St.')
    expect(townOf('(x)')).toBeNull()
  })

  it('takes the nearest station of a search, only if it is close', () => {
    const messe: StadaStation = { number: 3299, evaNumbers: [{ geographicCoordinates: { coordinates: [6.975, 50.9409] } }] }
    expect(nearestStation([messe, KOELN], 6.9587, 50.943)?.number).toBe(KOELN_STADA)
    expect(nearestStation([messe, KOELN], 7.1, 50.9)).toBeNull()
  })
})

describe('DbStations client', () => {
  const auth = { clientId: 'client', apiKey: 'key' }

  afterEach(() => resetDbStationsState())

  it('sends the credentials and reads the station', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ result: [KOELN] }))
    const station = await new DbStations(auth, fetcher as unknown as typeof fetch).station(KOELN_STADA)
    expect(station?.name).toBe('Köln Hbf')
    const [url, init] = fetcher.mock.calls[0]
    expect(String(url)).toBe(`https://apis.deutschebahn.com/db-api-marketplace/apis/station-data/v2/stations/${KOELN_STADA}`)
    expect(init?.headers).toMatchObject({ 'DB-Client-ID': 'client', 'DB-Api-Key': 'key' })
  })

  it('pauses after a 429', async () => {
    const fetcher = vi.fn(async () => new Response('', { status: 429, headers: { 'retry-after': '30' } }))
    const db = new DbStations(auth, fetcher as unknown as typeof fetch)
    await expect(db.equipment(1)).rejects.toMatchObject({ status: 429 })
    await expect(db.equipment(1)).rejects.toMatchObject({ message: 'cooling down' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('asks OpenBoards for one entry only to learn the StaDa number', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ departures: [], stopPlaces: [{ evaNumber: '8000207', ifopt: KOELN_DHID, stada: '3320' }] }),
    )
    expect(await new OpenBoards(auth, fetcher as unknown as typeof fetch).stationNumber(KOELN_DHID, 0, 3600)).toBe(KOELN_STADA)
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({ maxEntriesPerTransportType: 1 })
    resetOpenBoardsState()
  })
})

describe('/api/station', () => {
  const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext
  const base = { UPSTREAM_BASE: 'https://upstream.test', USER_AGENT: 'test' }
  const withDb = { DB_CLIENT_ID: 'client', DB_API_KEY: 'key' }

  afterEach(() => {
    vi.unstubAllGlobals()
    resetUpstreamState()
    resetOpenBoardsState()
    resetDbStationsState()
  })

  /** Answers like DB and Transitous; `stopPlaces` is what the board names. */
  function stubFetch(stopPlaces: { ifopt: string; stada: string }[], fasta: 'ok' | 'down' = 'ok') {
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        urls.push(url)
        if (url.endsWith('/open-boards/v1/departures')) return Response.json({ departures: [], stopPlaces })
        if (url.includes('/station-data/v2/stations/3320')) return Response.json({ result: [KOELN] })
        if (url.includes('/station-data/v2/stations?searchstring=')) return Response.json({ result: [KOELN] })
        if (url.includes('/fasta/v2/stations/3320')) return fasta === 'ok' ? Response.json(FACILITIES) : new Response('', { status: 500 })
        if (url.startsWith('https://upstream.test/api/v6/stop')) {
          return Response.json({ place: { name: 'Köln Hauptbahnhof', lat: 50.943, lon: 6.9587, stopId: 'x', modes: ['HIGHSPEED_RAIL'] }, routes: [] })
        }
        return new Response('', { status: 404 })
      }),
    )
    return urls
  }

  async function get(id: string, env: Partial<Env> = withDb) {
    const res = await worker.fetch(
      new Request(`https://api.test/api/station?id=${encodeURIComponent(id)}`) as Parameters<typeof worker.fetch>[0],
      { ...base, ...env } as Env,
      ctx,
    )
    return { status: res.status, body: (await res.json()) as StationFacilities }
  }

  it('finds the station by its DHID and lists facilities and elevators', async () => {
    stubFetch([{ ifopt: 'de:05315:11201', stada: '3320' }])
    const { status, body } = await get('de-DELFI_de:05315:11201')
    expect(status).toBe(200)
    expect(body).toMatchObject({ available: true, name: 'Köln Hbf', stepFree: 'yes' })
    expect(body.equipment?.map((e) => e.id)).toEqual(['4', '5', '3', '2'])
  })

  it('searches StaDa near the stop when the board does not name it', async () => {
    const urls = stubFetch([])
    const { body } = await get('de-DELFI_de:05315:11202')
    expect(body.available).toBe(true)
    expect(urls.some((u) => u.includes('searchstring=K%C3%B6ln*'))).toBe(true)
  })

  it('still shows the facilities when FaSta fails', async () => {
    stubFetch([{ ifopt: 'de:05315:11203', stada: '3320' }], 'down')
    const { body } = await get('de-DELFI_de:05315:11203')
    expect(body).toMatchObject({ available: true, equipment: null })
  })

  it('has nothing for stops outside Germany or without credentials, and asks no one', async () => {
    const urls = stubFetch([])
    expect((await get('ch-opentransportdata_8503000')).body.available).toBe(false)
    expect((await get('de-DELFI_de:05315:11204', {})).body.available).toBe(false)
    expect(urls).toEqual([])
  })
})
