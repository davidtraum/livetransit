import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  bahnBookingUrl,
  germanLocalTime,
  parseTicketQuery,
  ticketQuery,
  ticketTrip,
  TICKET_GRACE_SECONDS,
  type TicketTrip,
} from '../shared/tickets'
import type { Journey, JourneyLeg, JourneyStop, JourneyTransitLeg } from '../shared/types'
import type { StadaStation } from '../worker/src/dbStations'
import { resetDbStationsState } from '../worker/src/dbStations'
import worker from '../worker/src/index'
import { resetOpenBoardsState } from '../worker/src/openBoards'
import { resetUpstreamState } from '../worker/src/upstream'

const epoch = (iso: string) => Date.parse(iso) / 1000
const DEP = epoch('2026-12-16T07:05:00Z') // 08:05 in Germany

function stop(id: string | null, name: string, scheduled: number): JourneyStop {
  return { id, name, time: scheduled + 120, scheduled, track: null, trackChanged: false, cancelled: false }
}

function ride(from: JourneyStop, to: JourneyStop, line = 'RE 5'): JourneyTransitLeg {
  return {
    kind: 'transit',
    tripId: `${line}-${from.name}`,
    line,
    mode: 'regional',
    headsign: null,
    operator: null,
    realtime: true,
    cancelled: false,
    from,
    to,
    intermediate: [],
    runStart: from.scheduled ?? 0,
    runEnd: to.scheduled ?? 0,
  }
}

function journey(legs: JourneyLeg[]): Journey {
  return { dep: DEP - 300, scheduledDep: DEP - 300, arr: DEP + 7200, scheduledArr: DEP + 7200, transfers: 1, legs }
}

const KOELN = 'de-DELFI_de:05315:11201:3:4'
const BONN = 'de-DELFI_de:05314:61101'
const BERLIN = 'de-DELFI_de:11000:900003201'

describe('ticketTrip', () => {
  const walk: JourneyLeg = { kind: 'walk', from: null, to: 'Köln Hbf', dep: DEP - 300, arr: DEP - 60, distance: 300 }
  const toBonn = ride(stop(KOELN, 'Köln Hbf', DEP), stop(BONN, 'Bonn Hbf', DEP + 1800))
  const toBerlin = ride(stop(BONN, 'Bonn Hbf', DEP + 2400), stop(BERLIN, 'Berlin Hbf', DEP + 7000), 'ICE 1')

  it('goes from boarding the first ride to leaving the last, at its planned departure', () => {
    expect(ticketTrip(journey([walk, toBonn, toBerlin]), DEP - 3600)).toEqual({
      fromId: KOELN,
      toId: BERLIN,
      fromName: 'Köln Hbf',
      toName: 'Berlin Hbf',
      dep: DEP,
    })
  })

  it('is there shortly after the departure, not later', () => {
    expect(ticketTrip(journey([toBonn]), DEP + TICKET_GRACE_SECONDS)).not.toBeNull()
    expect(ticketTrip(journey([toBonn]), DEP + TICKET_GRACE_SECONDS + 1)).toBeNull()
  })

  it('needs a ride with stop ids that starts or ends in Germany', () => {
    expect(ticketTrip(journey([walk]), DEP)).toBeNull()
    expect(ticketTrip(journey([ride(stop(null, 'Köln Hbf', DEP), stop(BONN, 'Bonn Hbf', DEP + 1800))]), DEP)).toBeNull()
    const abroad = ride(stop('ch-opentransportdata_8503000', 'Zürich HB', DEP), stop('it-trenitalia_S01700', 'Milano Centrale', DEP + 9000))
    expect(ticketTrip(journey([abroad]), DEP)).toBeNull()
    const intoGermany = ride(stop('ch-opentransportdata_8503000', 'Zürich HB', DEP), stop(KOELN, 'Köln Hbf', DEP + 9000))
    expect(ticketTrip(journey([intoGermany]), DEP)?.toId).toBe(KOELN)
  })
})

describe('ticket query', () => {
  const trip: TicketTrip = { fromId: KOELN, toId: BERLIN, fromName: 'Köln Hbf', toName: 'Berlin Hbf', dep: DEP }

  it('comes back as it went', () => {
    expect(parseTicketQuery(new URLSearchParams(ticketQuery(trip)))).toEqual(trip)
  })

  it('turns down what is missing or out of range', () => {
    const q = (over: Record<string, string>) => new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(ticketQuery(trip))), ...over })
    expect(parseTicketQuery(q({ from: '' }))).toBeNull()
    expect(parseTicketQuery(q({ toName: ' ' }))).toBeNull()
    expect(parseTicketQuery(q({ to: 'x'.repeat(301) }))).toBeNull()
    expect(parseTicketQuery(q({ time: 'soon' }))).toBeNull()
    expect(parseTicketQuery(q({ time: '-1' }))).toBeNull()
    expect(parseTicketQuery(new URLSearchParams())).toBeNull()
  })
})

describe('germanLocalTime', () => {
  it('is the time in Germany, in winter and in summer, midnight as 00', () => {
    expect(germanLocalTime(DEP)).toBe('2026-12-16T08:05:00')
    expect(germanLocalTime(epoch('2026-07-01T16:30:15Z'))).toBe('2026-07-01T18:30:15')
    expect(germanLocalTime(epoch('2026-12-15T23:00:00Z'))).toBe('2026-12-16T00:00:00')
  })
})

/** The fragment of a bahn.de link as key → decoded value. */
function fragment(url: string): Record<string, string> {
  const [base, hash] = url.split('#')
  expect(base).toBe('https://www.bahn.de/buchung/fahrplan/suche')
  return Object.fromEntries(hash.split('&').map((kv) => kv.split('=')).map(([k, v]) => [k, decodeURIComponent(v)]))
}

describe('bahnBookingUrl', () => {
  it('names DB stations by their number and starts the search at the departure', () => {
    const url = bahnBookingUrl({ name: 'Köln Hbf', eva: 8000207 }, { name: 'Berlin Hbf', eva: 8011160 }, DEP)
    expect(fragment(url)).toEqual({
      sts: 'true',
      so: 'Köln Hbf',
      zo: 'Berlin Hbf',
      soid: 'A=1@O=Köln Hbf@L=8000207@',
      zoid: 'A=1@O=Berlin Hbf@L=8011160@',
      sot: 'ST',
      zot: 'ST',
      soei: '8000207',
      zoei: '8011160',
      hd: '2026-12-16T08:05:00',
      hza: 'D',
    })
    expect(url).toContain('&so=K%C3%B6ln%20Hbf&')
    expect(url).toContain('&hd=2026-12-16T08:05:00&')
  })

  it('takes other stops by their spot, and by name when that is all there is', () => {
    const f = fragment(bahnBookingUrl({ name: 'Neumarkt', lat: 50.935611, lon: 6.948194 }, { name: 'Zürich HB' }, DEP))
    expect(f).toMatchObject({ so: 'Neumarkt', soid: 'A=2@O=Neumarkt@X=6948194@Y=50935611@', sot: 'ADR', zo: 'Zürich HB' })
    expect(f).not.toHaveProperty('soei')
    expect(f).not.toHaveProperty('zoid')
    expect(f).not.toHaveProperty('zot')
  })

  it('keeps names from breaking the location id', () => {
    const f = fragment(bahnBookingUrl({ name: 'Bus @ Bahnhof = Mitte', eva: 1 }, { name: 'B', eva: 2 }, DEP))
    expect(f.soid).toBe('A=1@O=Bus Bahnhof Mitte@L=1@')
  })
})

describe('/api/tickets', () => {
  const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext
  const base = { UPSTREAM_BASE: 'https://upstream.test', USER_AGENT: 'test' }
  const withDb = { DB_CLIENT_ID: 'client', DB_API_KEY: 'key' }

  const KOELN_STATION: StadaStation = {
    number: 3320,
    name: 'Köln Hbf',
    evaNumbers: [
      { number: 8073368, isMain: false, geographicCoordinates: { coordinates: [6.9589, 50.9431] } },
      { number: 8000207, isMain: true, geographicCoordinates: { coordinates: [6.958731, 50.943029] } },
    ],
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    resetUpstreamState()
    resetOpenBoardsState()
    resetDbStationsState()
  })

  /** DB knows the stop place `knownDhid` as Köln Hbf; Transitous knows every stop (or none: `upstream` down). */
  function stubFetch(knownDhid: string, upstream: 'ok' | 'down' = 'ok') {
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        urls.push(url)
        if (url.endsWith('/open-boards/v1/departures')) {
          const dhid = (JSON.parse(String(init?.body)) as { stopPlaceOrStation: { dhids: string[] } }).stopPlaceOrStation.dhids[0]
          return Response.json({ departures: [], stopPlaces: dhid === knownDhid ? [{ ifopt: dhid, stada: '3320' }] : [] })
        }
        if (url.includes('/station-data/v2/stations/3320')) return Response.json({ result: [KOELN_STATION] })
        if (url.includes('/station-data/v2/stations?searchstring=')) return Response.json({ result: [] })
        if (url.startsWith('https://upstream.test/api/v6/stop')) {
          if (upstream === 'down') return new Response('', { status: 500 })
          return Response.json({ place: { name: 'Bonn Bertha-von-Suttner-Platz', lat: 50.7371, lon: 7.1012, stopId: 'x', modes: ['TRAM'] }, routes: [] })
        }
        return new Response('', { status: 404 })
      }),
    )
    return urls
  }

  async function get(trip: TicketTrip | string, env: Partial<Env> = withDb) {
    const query = typeof trip === 'string' ? trip : ticketQuery(trip)
    return worker.fetch(new Request(`https://api.test/api/tickets?${query}`) as Parameters<typeof worker.fetch>[0], { ...base, ...env } as Env, ctx)
  }

  it('sends the browser to bahn.de, a DB station by its main number and another stop by its spot', async () => {
    stubFetch('de:05315:11301')
    const res = await get({ fromId: 'de-DELFI_de:05315:11301:3:4', toId: 'de-DELFI_de:05314:61301', fromName: 'Köln Hauptbahnhof', toName: 'Bertha-von-Suttner-Platz', dep: DEP })
    expect(res.status).toBe(302)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(fragment(res.headers.get('location')!)).toMatchObject({
      so: 'Köln Hbf',
      soid: 'A=1@O=Köln Hbf@L=8000207@',
      soei: '8000207',
      zo: 'Bertha-von-Suttner-Platz',
      zoid: 'A=2@O=Bertha-von-Suttner-Platz@X=7101200@Y=50737100@',
      zot: 'ADR',
      hd: '2026-12-16T08:05:00',
    })
  })

  it('asks DB nothing for stops abroad or without credentials, and falls back to the names', async () => {
    const urls = stubFetch('de:05315:11302', 'down')
    const res = await get({ fromId: 'ch-opentransportdata_8503000', toId: 'de-DELFI_de:05315:11302', fromName: 'Zürich HB', toName: 'Köln Hbf', dep: DEP }, {})
    expect(res.status).toBe(302)
    const f = fragment(res.headers.get('location')!)
    expect(f).toMatchObject({ so: 'Zürich HB', zo: 'Köln Hbf' })
    expect(f).not.toHaveProperty('soid')
    expect(urls.some((u) => u.includes('deutschebahn.com'))).toBe(false)
  })

  it('turns down an incomplete query', async () => {
    stubFetch('de:05315:11303')
    const res = await get('from=a&to=b')
    expect(res.status).toBe(400)
  })
})
