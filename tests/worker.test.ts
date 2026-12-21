import { afterEach, describe, expect, it, vi } from 'vitest'
import { distance, positionAt, prepareSegment } from '../shared/geo'
import { decodePolyline, encodePolyline, type LonLat } from '../shared/polyline'
import type { TripDetails } from '../shared/types'
import { matchesAllWords, searchOrigin, sortByDistance, toPlaceMatches } from '../worker/src/geocode'
import worker from '../worker/src/index'
import { buildTripDetails } from '../worker/src/trip'
import { resetUpstreamState, type UpItinerary, type UpTripSegment } from '../worker/src/upstream'
import { buildVehicles } from '../worker/src/vehicles'

const iso = (s: number) => new Date(s * 1000).toISOString()

function segment(over: Partial<UpTripSegment> & { dep: number; arr: number; coords: LonLat[] }): UpTripSegment {
  return {
    trips: [{ tripId: 'trip-1', displayName: 'S6' }],
    mode: 'SUBURBAN',
    from: { name: 'A', lat: over.coords[0][1], lon: over.coords[0][0] },
    to: { name: 'B', lat: over.coords.at(-1)![1], lon: over.coords.at(-1)![0] },
    departure: iso(over.dep),
    arrival: iso(over.arr),
    scheduledDeparture: iso(over.dep - 60),
    scheduledArrival: iso(over.arr - 120),
    realTime: true,
    polyline: encodePolyline(over.coords, 5),
    ...over,
  }
}

describe('buildVehicles', () => {
  it('groups segments by trip, maps modes and computes the delay', () => {
    const vs = buildVehicles(
      [
        segment({ dep: 1000, arr: 1100, coords: [[8, 50], [8.1, 50]] }),
        segment({ dep: 1160, arr: 1260, coords: [[8.1, 50], [8.2, 50]], from: { name: 'B', lat: 50, lon: 8.1 }, to: { name: 'C', lat: 50, lon: 8.2 } }),
        segment({ dep: 1000, arr: 1100, coords: [[9, 50], [9.1, 50]], trips: [{ tripId: 'plane', displayName: 'LH1' }], mode: 'AIRPLANE' }),
      ],
      { start: 1000, end: 1300, precision: 5 },
    )
    expect(vs).toHaveLength(1)
    expect(vs[0]).toMatchObject({ id: 'trip-1', line: 'S6', mode: 'suburban', delay: 120 })
    expect(vs[0].segments.map((s) => s.to)).toEqual(['B', 'C'])
  })

  it('shows monorails like the Wuppertal Schwebebahn (upstream mode OTHER) as such', () => {
    const [v] = buildVehicles(
      [segment({ dep: 1000, arr: 1100, coords: [[7.15, 51.25], [7.16, 51.25]], trips: [{ tripId: 'schwebebahn', displayName: '60' }], mode: 'OTHER' })],
      { start: 1000, end: 1300, precision: 5 },
    )
    expect(v).toMatchObject({ id: 'schwebebahn', line: '60', mode: 'monorail' })
  })

  it('does not call a trip without line and mode (upstream OTHER, no name) a monorail', () => {
    // e.g. an extra RE 7 to Dessau, added in realtime without a route
    const [v] = buildVehicles(
      [segment({ dep: 1000, arr: 1100, coords: [[13.64, 52.24], [13.64, 52.25]], trips: [{ tripId: 'added' }], mode: 'OTHER' })],
      { start: 1000, end: 1300, precision: 5 },
    )
    expect(v).toMatchObject({ id: 'added', line: '?', mode: 'other' })
  })

  it('trims long hops to the time window without moving the vehicle', () => {
    const coords: LonLat[] = [[8, 50], [9, 50]] // ~71 km in 40 minutes
    const raw = segment({ dep: 0, arr: 2400, coords })
    const [v] = buildVehicles([raw], { start: 600, end: 780, precision: 5 })
    const trimmed = v.segments[0]
    expect(trimmed.dep).toBeCloseTo(600, 1)
    expect(trimmed.arr).toBeCloseTo(780, 1)
    expect(trimmed.poly.length).toBeLessThan(raw.polyline.length + 20)

    const full = [prepareSegment({ dep: 0, arr: 2400, from: 'A', to: 'B', poly: raw.polyline }, 5)]
    const cut = [prepareSegment(trimmed, 5)]
    for (const t of [600, 650, 700, 780]) {
      expect(positionAt(cut, t)!.pos[0]).toBeCloseTo(positionAt(full, t)!.pos[0], 4)
    }
  })
})

describe('buildTripDetails', () => {
  it('splits the shape at the stops', () => {
    const shape: LonLat[] = [
      [8.0, 50.0],
      [8.05, 50.0],
      [8.1, 50.0],
      [8.15, 50.0],
      [8.2, 50.0],
    ]
    const it: UpItinerary = {
      legs: [
        {
          mode: 'TRAM',
          displayName: '12',
          headsign: 'Endstation',
          agencyName: 'VGF',
          realTime: true,
          from: { name: 'A', lat: 50.0, lon: 8.0, departure: iso(1000), scheduledDeparture: iso(1000) },
          intermediateStops: [
            {
              name: 'B',
              lat: 50.0003,
              lon: 8.1,
              arrival: iso(1100),
              departure: iso(1130),
              scheduledArrival: iso(1080),
              scheduledDeparture: iso(1110),
              track: '4',
              scheduledTrack: '2',
            },
          ],
          to: { name: 'C', lat: 50.0, lon: 8.2, arrival: iso(1250), scheduledArrival: iso(1230) },
          legGeometry: { points: encodePolyline(shape, 6), precision: 6 },
        },
      ],
    }
    const d = buildTripDetails('t', it)!
    expect(d).toMatchObject({ line: '12', mode: 'tram', headsign: 'Endstation', operator: 'VGF', realtime: true })
    expect(d.stops.map((s) => s.name)).toEqual(['A', 'B', 'C'])
    // the tram uses another track than planned at B
    expect(d.stops.map((s) => [s.track, s.trackChanged])).toEqual([
      [null, false],
      ['4', true],
      [null, false],
    ])
    expect(d.segments).toHaveLength(2)
    expect(d.segments[0]).toMatchObject({ dep: 1000, arr: 1100, from: 'A', to: 'B' })
    expect(d.segments[1]).toMatchObject({ dep: 1130, arr: 1250, from: 'B', to: 'C' })

    const prepared = d.segments.map((s) => prepareSegment(s, d.precision))
    // halfway through the second hop the tram is halfway between B and C
    expect(positionAt(prepared, 1190)!.pos[0]).toBeCloseTo(8.15, 3)
  })

  // a street grid in meters: x east, y north
  const LAT = 51.27
  const M_PER_DEG_LON = 111_195 * Math.cos((LAT * Math.PI) / 180)
  const xy = (x: number, y: number): LonLat => [7.18 + x / M_PER_DEG_LON, LAT + y / 111_195]
  const bus = (shape: LonLat[], stops: { name: string; at: LonLat; arr: number; dep: number }[]): UpItinerary => {
    const place = (s: (typeof stops)[number]) => ({ name: s.name, lon: s.at[0], lat: s.at[1], arrival: iso(s.arr), departure: iso(s.dep) })
    return {
      legs: [
        {
          mode: 'BUS',
          displayName: '622',
          realTime: false,
          from: place(stops[0]),
          intermediateStops: stops.slice(1, -1).map(place),
          to: place(stops[stops.length - 1]),
          legGeometry: { points: encodePolyline(shape, 6), precision: 6 },
        },
      ],
    }
  }
  const ends = (d: TripDetails) =>
    d.segments.map((s) => {
      const c = decodePolyline(s.poly, d.precision)
      return [c[0], c[c.length - 1]]
    })

  it('cuts the shape right at the stops, not where it first comes near them', () => {
    // straight street with a shape point every 10 m, stops 8 m beside it
    const shape = Array.from({ length: 61 }, (_, i) => xy(i * 10, 0))
    const d = buildTripDetails(
      't',
      bus(shape, [
        { name: 'A', at: xy(0, -8), arr: 1000, dep: 1000 },
        { name: 'B', at: xy(300, -8), arr: 1060, dep: 1060 },
        { name: 'C', at: xy(600, -8), arr: 1120, dep: 1120 },
      ]),
    )!
    const [[a, b1], [b2, c]] = ends(d)
    expect(distance(a, xy(0, 0))).toBeLessThan(2)
    expect(distance(b1, xy(300, 0))).toBeLessThan(2)
    expect(distance(b2, xy(300, 0))).toBeLessThan(2)
    expect(distance(c, xy(600, 0))).toBeLessThan(2)

    // the same place the map data (hops cut by the server) puts the bus at
    const prepared = d.segments.map((s) => prepareSegment(s, d.precision))
    for (const [t, x] of [[1030, 150], [1060, 300], [1090, 450]]) {
      expect(distance(positionAt(prepared, t)!.pos, xy(x, 0))).toBeLessThan(2)
    }
  })

  it('keeps a stop on the first pass when the line comes back past it even closer', () => {
    // out east on y = 0, back west on y = 6; B is closer to the way back than to the way out
    const shape = [
      ...Array.from({ length: 61 }, (_, i) => xy(i * 10, 0)),
      ...Array.from({ length: 61 }, (_, i) => xy(600 - i * 10, 6)),
    ]
    const d = buildTripDetails(
      't',
      bus(shape, [
        { name: 'A', at: xy(0, -8), arr: 1000, dep: 1000 },
        { name: 'B', at: xy(300, 4), arr: 1060, dep: 1070 },
        { name: 'T', at: xy(606, 3), arr: 1130, dep: 1140 },
        { name: 'C', at: xy(300, 14), arr: 1200, dep: 1210 },
        { name: 'D', at: xy(0, 14), arr: 1270, dep: 1270 },
      ]),
    )!
    const cuts = [ends(d)[0][0], ...ends(d).map(([, end]) => end)]
    const expected = [xy(0, 0), xy(300, 0), xy(600, 3), xy(300, 6), xy(0, 6)]
    cuts.forEach((p, i) => expect(distance(p, expected[i])).toBeLessThan(2))
  })
})

describe('GET /api/trip', () => {
  const env = { UPSTREAM_BASE: 'https://upstream.test', USER_AGENT: 'test' } as Env
  const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext
  const run: UpItinerary = {
    legs: [
      {
        mode: 'TRAM',
        displayName: '12',
        realTime: true,
        from: { name: 'A', lat: 50, lon: 8, departure: iso(1000), scheduledDeparture: iso(1000) },
        to: { name: 'B', lat: 50, lon: 8.1, arrival: iso(1100), scheduledArrival: iso(1100) },
      },
    ],
  }
  const get = async (path: string) => {
    const res = await worker.fetch(new Request(`https://api.test${path}`) as Parameters<typeof worker.fetch>[0], env, ctx)
    return { cache: res.headers.get('cache-control'), at: ((await res.json()) as TripDetails).generatedAt }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    resetUpstreamState()
  })

  it('loads a trip anew when pulled to refresh, and hands that out from then on', async () => {
    // the start of a 15-second bucket
    const t = 1_797_063_300
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(t * 1000)
    const upstream = vi.fn(async () => Response.json(run))
    vi.stubGlobal('fetch', upstream)

    expect(await get('/api/trip?id=refresh-me')).toEqual({ cache: 'public, max-age=10', at: t })
    vi.setSystemTime((t + 5) * 1000)
    // within the bucket: from the cache
    expect((await get('/api/trip?id=refresh-me')).at).toBe(t)
    expect(upstream).toHaveBeenCalledTimes(1)

    // pulled to refresh: anew, and not kept by the browser
    expect(await get('/api/trip?id=refresh-me&fresh=1')).toEqual({ cache: 'no-store', at: t + 5 })
    expect(upstream).toHaveBeenCalledTimes(2)
    // the next ones in the bucket get the new answer
    expect((await get('/api/trip?id=refresh-me')).at).toBe(t + 5)
    expect(upstream).toHaveBeenCalledTimes(2)
  })
})

describe('toPlaceMatches', () => {
  it('puts stops first and drops duplicate stops from other feeds', () => {
    const out = toPlaceMatches([
      { type: 'PLACE', name: 'Parkhaus', id: 'p', lat: 50.1, lon: 8.68 },
      { type: 'STOP', name: 'Konstablerwache', id: 's1', lat: 50.1146, lon: 8.6871, modes: ['SUBWAY', 'TRAM'], areas: [{ name: 'Frankfurt am Main', default: true }] },
      { type: 'STOP', name: 'Frankfurt(M)Konstablerwache', id: 's2', lat: 50.1147, lon: 8.6872, modes: [] },
    ])
    expect(out.map((p) => p.id)).toEqual(['s1', 'p'])
    expect(out[0]).toMatchObject({ area: 'Frankfurt am Main', modes: ['subway', 'tram'] })
  })

  it('keeps a station that the upstream ranks below exact-word places', () => {
    // "düssel": the upstream ranks cafés named "Düssel…" above Düsseldorf Hbf
    const poi = (name: string, i: number) => ({ type: 'PLACE' as const, name, id: `p${i}`, lat: 51.22, lon: 6.77 + i / 100 })
    const out = toPlaceMatches(
      [
        poi('Düssel', 0),
        { type: 'STOP', name: 'Wülfrath Düssel', id: 'bus', lat: 51.27, lon: 7.04, modes: ['BUS'] },
        ...['Haus Düssel', 'Düssel-Quelle', 'Düsseldorf', 'Düssel Cut', 'Düssel-Café', 'Düssel Nails', 'Düssel-Kiosk', 'Groß Düssel', 'Klärwerk Düssel', 'Düsseltal'].map((n, i) => poi(n, i + 1)),
        { type: 'STOP', name: 'Düsseldorf Hbf', id: 'hbf', lat: 51.2198, lon: 6.7944, modes: ['LONG_DISTANCE', 'REGIONAL_RAIL', 'SUBWAY'] },
      ],
      undefined,
      4,
    )
    expect(out.map((p) => p.id)).toEqual(['hbf', 'bus', 'p0', 'p1'])
  })

  it('does not lift a nearby station that only shares part of the search above the one searched for', () => {
    // "wuppertal hbf" in Koblenz: the upstream also returns every other Hauptbahnhof
    const rail = ['LONG_DISTANCE', 'REGIONAL_RAIL']
    const hbf = (id: string, name: string, area: string, lat: number, lon: number) =>
      ({ type: 'STOP' as const, name, id, lat, lon, modes: rail, areas: [{ name: area, default: true }] })
    const out = toPlaceMatches(
      [
        hbf('wup', 'Wuppertal Hbf', 'Wuppertal', 51.254, 7.15),
        { type: 'PLACE', name: 'Wuppertal Hauptbahnhof Parkhaus', id: 'park', lat: 51.255, lon: 7.151 },
        hbf('ko', 'Koblenz Hauptbahnhof', 'Koblenz', 50.351, 7.588),
        hbf('bn', 'Bonn Hauptbahnhof', 'Bonn', 50.732, 7.097),
        hbf('k', 'Köln Hauptbahnhof', 'Köln', 50.943, 6.958),
      ],
      { lat: 50.4, lon: 7.6 },
      10,
      'wuppertal hbf',
    )
    expect(out.map((p) => p.id)).toEqual(['wup', 'park', 'ko', 'bn', 'k'])
  })
})

describe('matchesAllWords', () => {
  it('matches every word as a prefix, with Hbf and Hauptbahnhof alike', () => {
    expect(matchesAllWords('wuppertal hbf', 'Wuppertal Hauptbahnhof')).toBe(true)
    expect(matchesAllWords('wuppertal hauptb', 'Wuppertal Hbf')).toBe(true)
    expect(matchesAllWords('wuppertal hb', 'Wuppertal Hbf')).toBe(true)
    expect(matchesAllWords('wuppertal hbf', 'Koblenz Hauptbahnhof', ['Koblenz'])).toBe(false)
    expect(matchesAllWords('döppersberg wupp', 'Döppersberg', ['Wuppertal'])).toBe(true)
    expect(matchesAllWords('koln hbf', 'Köln Hbf')).toBe(true)
    expect(matchesAllWords('strasse', 'Hauptstraße')).toBe(false)
    expect(matchesAllWords('', 'egal')).toBe(true)
  })
})

describe('search near the user', () => {
  const place = (id: string, lat: number, lon: number) =>
    ({ id, name: id, type: 'STOP', lat, lon, area: null, modes: [] }) as const

  it('sorts results nearest first, keeping relevance within a distance band', () => {
    const munich = { lat: 48.14, lon: 11.56 }
    const out = sortByDistance(
      [place('paris', 48.86, 2.35), place('vienna', 48.2, 16.37), place('munich-a', 48.14, 11.58), place('munich-b', 48.15, 11.55)],
      munich,
    )
    expect(out.map((p) => p.id)).toEqual(['munich-a', 'munich-b', 'vienna', 'paris'])
  })

  it('prefers the GPS position the app sent over the IP location', () => {
    const cf = { latitude: '52.52', longitude: '13.40' }
    expect(searchOrigin(new URL('https://x/api/geocode?q=a&lat=48.137&lon=11.575'), cf)).toEqual({ lat: 48.1, lon: 11.6 })
    expect(searchOrigin(new URL('https://x/api/geocode?q=a'), cf)).toEqual({ lat: 52.5, lon: 13.4 })
    expect(searchOrigin(new URL('https://x/api/geocode?q=a&lat=abc&lon=1'), undefined)).toBeNull()
    expect(searchOrigin(new URL('https://x/api/geocode?q=a'), {})).toBeNull()
  })
})
