import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/src/index'
import { buildStopBoard, buildStopInfo, buildStopMarkers } from '../worker/src/stops'
import { resetUpstreamState, type UpStopTime } from '../worker/src/upstream'

const iso = (s: number) => new Date(s * 1000).toISOString()

describe('buildStopMarkers', () => {
  it('maps modes, drops unusable stops and copies of big stations from other feeds', () => {
    const out = buildStopMarkers([
      { name: 'P+R', stopId: 'pr', lat: 50.1067, lon: 8.6594, modes: ['RIDE_SHARING'], importance: 0 },
      { name: 'Frankfurt (Main) Hauptbahnhof', stopId: 'hbf', lat: 50.10668, lon: 8.662828, importance: 0.0306, modes: ['HIGHSPEED_RAIL', 'REGIONAL_RAIL', 'SUBURBAN', 'TRAM', 'BUS'] },
      { name: 'Francfort sur le Main', stopId: 'sncf', lat: 50.1071, lon: 8.6635, importance: 0.0005, modes: ['HIGHSPEED_RAIL'] },
      { name: 'Platz der Republik', stopId: 'pdr', lat: 50.1093, lon: 8.6639, importance: 0.0003, modes: ['TRAM', 'BUS'] },
      { name: 'Weserstraße', stopId: 'wes', lat: 50.1075, lon: 8.6655, importance: 0.00001, modes: ['BUS'] },
    ])
    expect(out.map((s) => s.id)).toEqual(['hbf', 'pdr', 'wes'])
    expect(out[0].modes).toEqual(['longdistance', 'regional', 'suburban', 'tram', 'bus'])
  })

  it('keeps neighbouring rail stations with modes the busier one does not have', () => {
    const out = buildStopMarkers([
      { name: 'Hbf', stopId: 'a', lat: 50, lon: 8, importance: 0.03, modes: ['LONG_DISTANCE', 'REGIONAL_RAIL'] },
      { name: 'Hbf (U)', stopId: 'b', lat: 50.001, lon: 8, importance: 0.01, modes: ['SUBWAY'] },
    ])
    expect(out.map((s) => s.id)).toEqual(['a', 'b'])
  })

  it('keeps stations served only by a monorail or a cable car', () => {
    const out = buildStopMarkers([
      { name: 'Wuppertal Ohligsmühle', stopId: 'ohl', lat: 51.2554, lon: 7.1465, importance: 0.001, modes: ['OTHER'] },
      { name: 'Köln Seilbahn Zoo', stopId: 'zoo', lat: 50.9601, lon: 6.9758, importance: 0.0001, modes: ['AERIAL_LIFT'] },
    ])
    expect(out.map((s) => [s.id, s.modes])).toEqual([
      ['ohl', ['monorail']],
      ['zoo', ['tram']],
    ])
  })
})

describe('buildStopInfo', () => {
  it('lists local lines once, by mode and in natural order', () => {
    const info = buildStopInfo({
      place: { name: 'Hauptbahnhof', stopId: 'hbf', lat: 50.1, lon: 8.66, modes: ['SUBURBAN', 'BUS'] },
      routes: [
        { mode: 'BUS', routeShortName: '64' },
        { mode: 'SUBURBAN', routeShortName: 'S10' },
        { mode: 'SUBURBAN', routeShortName: 'S2' },
        { mode: 'SUBURBAN', routeShortName: 'S2' },
        { mode: 'HIGHSPEED_RAIL', routeShortName: '11' },
        { mode: 'COACH', routeShortName: '' },
        { mode: 'BUS', routeShortName: 'BlaBlaCar Bus' },
        { mode: 'BUS', routeShortName: '37' },
      ],
    })
    expect(info.lines.map((l) => l.name)).toEqual(['S2', 'S10', '37', '64'])
    // modes come from the routes too, not only from the stop itself
    expect(info.modes).toEqual(['longdistance', 'suburban', 'coach', 'bus'])
  })

  it('lists the Schwebebahn line as a monorail between rail and bus', () => {
    const info = buildStopInfo({
      place: { name: 'Wuppertal Hbf', stopId: 'w', lat: 51.254, lon: 7.15, modes: ['REGIONAL_RAIL', 'OTHER', 'BUS'] },
      routes: [
        { mode: 'BUS', routeShortName: '600' },
        { mode: 'OTHER', routeShortName: '60' },
        { mode: 'SUBURBAN', routeShortName: 'S8' },
      ],
    })
    expect(info.lines).toEqual([
      { mode: 'suburban', name: 'S8' },
      { mode: 'monorail', name: '60' },
      { mode: 'bus', name: '600' },
    ])
  })
})

function stopTime(over: Partial<UpStopTime> & { place: UpStopTime['place'] }): UpStopTime {
  return { mode: 'SUBURBAN', realTime: true, tripId: 't1', displayName: 'S6', headsign: 'Darmstadt', tripFrom: { name: 'Bad Vilbel' }, tripTo: { name: 'Darmstadt Hbf' }, ...over }
}

describe('buildStopBoard', () => {
  const at = (name: string, extra: Partial<UpStopTime['place']>) => ({ name, lat: 50, lon: 8, ...extra })

  it('builds departures with delay and track change, skipping trips that end here', () => {
    const board = buildStopBoard(
      'x',
      'departures',
      {
        place: at('X', {}),
        nextPageCursor: 'next',
        stopTimes: [
          stopTime({ tripId: 'late', place: at('X', { departure: iso(1300), scheduledDeparture: iso(1180), track: '3', scheduledTrack: '2' }) }),
          stopTime({ tripId: 'early', displayName: 'RB12 (21513)', mode: 'REGIONAL_RAIL', headsign: '', place: at('X', { departure: iso(1200), scheduledDeparture: iso(1200), track: '9' }) }),
          stopTime({ tripId: 'ends', place: at('X', { arrival: iso(1100), scheduledArrival: iso(1100), pickupType: 'NOT_ALLOWED' }) }),
          stopTime({ tripId: 'ferry', mode: 'FERRY', place: at('X', { departure: iso(1250), scheduledDeparture: iso(1250) }) }),
        ],
      },
      1000,
    )
    expect(board.events.map((e) => e.tripId)).toEqual(['early', 'late'])
    expect(board.events[0]).toMatchObject({ line: 'RB12 (21513)', mode: 'regional', direction: 'Darmstadt Hbf', track: '9', trackChanged: false })
    expect(board.events[1]).toMatchObject({ time: 1300, scheduled: 1180, track: '3', trackChanged: true, cancelled: false })
    expect(board.nextCursor).toBe('next')
  })

  it('shows arrivals with their origin and drops copies of the same trip from another feed', () => {
    const board = buildStopBoard(
      'x',
      'arrivals',
      {
        place: at('X', {}),
        stopTimes: [
          stopTime({ tripId: 'de', displayName: 'EC 7', mode: 'LONG_DISTANCE', tripFrom: { name: 'Hamburg-Altona' }, place: at('X', { arrival: iso(1500), scheduledArrival: iso(1440), departure: iso(1600) }) }),
          stopTime({ tripId: 'ch', displayName: 'EC7', mode: 'LONG_DISTANCE', realTime: false, tripFrom: { name: 'Hamburg Altona' }, place: at('X', { arrival: iso(1440), scheduledArrival: iso(1440) }) }),
          stopTime({ tripId: 'starts', tripCancelled: true, place: at('X', { departure: iso(1400), scheduledDeparture: iso(1400), dropoffType: 'NOT_ALLOWED' }) }),
          stopTime({ tripId: 'gone', place: at('X', { arrival: iso(1450), scheduledArrival: iso(1450), cancelled: true }) }),
        ],
      },
      1000,
    )
    expect(board.events.map((e) => e.tripId)).toEqual(['gone', 'de'])
    expect(board.events[0].cancelled).toBe(true)
    expect(board.events[1]).toMatchObject({ direction: 'Hamburg-Altona', time: 1500, realtime: true })
    expect(board.nextCursor).toBeNull()
  })
})

describe('station endpoints', () => {
  const env = { UPSTREAM_BASE: 'https://upstream.test', USER_AGENT: 'test' } as Env
  const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext
  const get = (path: string) => worker.fetch(new Request(`https://api.test${path}`) as Parameters<typeof worker.fetch>[0], env, ctx)

  afterEach(() => {
    vi.unstubAllGlobals()
    resetUpstreamState()
  })

  it('serve station tiles only at the station zoom and ask for grouped stops', async () => {
    const upstream = vi.fn(async (_url: URL) => Response.json([{ name: 'Hbf', stopId: 'hbf', lat: 50.1, lon: 8.66, modes: ['SUBURBAN'], importance: 0.03 }]))
    vi.stubGlobal('fetch', upstream)
    expect((await get('/api/stops/10/536/346')).status).toBe(400)
    const res = await get('/api/stops/12/2146/1386')
    expect(res.status).toBe(200)
    expect(((await res.json()) as { stops: { id: string }[] }).stops.map((s) => s.id)).toEqual(['hbf'])
    const url = new URL(String(upstream.mock.calls[0][0]))
    expect(url.pathname).toBe('/api/v6/map/stops')
    expect(url.searchParams.get('grouped')).toBe('true')
  })

  it('ask for upcoming arrivals, not past ones, and report unknown stops as 404', async () => {
    const upstream = vi.fn(async (url: URL) =>
      String(url).includes('stopId=missing')
        ? Response.json({ error: 'stop not found' }, { status: 404 })
        : Response.json({ stopTimes: [], place: { name: 'X', lat: 50, lon: 8 }, nextPageCursor: 'c' }),
    )
    vi.stubGlobal('fetch', upstream)
    const res = await get('/api/stoptimes?id=s1&kind=arrivals')
    expect(res.status).toBe(200)
    const url = new URL(String(upstream.mock.calls[0][0]))
    expect(url.searchParams.get('arriveBy')).toBe('true')
    expect(url.searchParams.get('direction')).toBe('LATER')
    expect((await get('/api/stoptimes?id=s1&kind=sideways')).status).toBe(400)
    expect((await get('/api/stoptimes?id=missing')).status).toBe(404)
  })
})
