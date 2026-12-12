import { describe, expect, it } from 'vitest'
import { positionAt, prepareSegment } from '../shared/geo'
import { encodePolyline, type LonLat } from '../shared/polyline'
import { searchOrigin, sortByDistance, toPlaceMatches } from '../worker/src/geocode'
import { buildTripDetails } from '../worker/src/trip'
import type { UpItinerary, UpTripSegment } from '../worker/src/upstream'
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
            { name: 'B', lat: 50.0003, lon: 8.1, arrival: iso(1100), departure: iso(1130), scheduledArrival: iso(1080), scheduledDeparture: iso(1110) },
          ],
          to: { name: 'C', lat: 50.0, lon: 8.2, arrival: iso(1250), scheduledArrival: iso(1230) },
          legGeometry: { points: encodePolyline(shape, 6), precision: 6 },
        },
      ],
    }
    const d = buildTripDetails('t', it)!
    expect(d).toMatchObject({ line: '12', mode: 'tram', headsign: 'Endstation', operator: 'VGF', realtime: true })
    expect(d.stops.map((s) => s.name)).toEqual(['A', 'B', 'C'])
    expect(d.segments).toHaveLength(2)
    expect(d.segments[0]).toMatchObject({ dep: 1000, arr: 1100, from: 'A', to: 'B' })
    expect(d.segments[1]).toMatchObject({ dep: 1130, arr: 1250, from: 'B', to: 'C' })

    const prepared = d.segments.map((s) => prepareSegment(s, d.precision))
    // halfway through the second hop the tram is halfway between B and C
    expect(positionAt(prepared, 1190)!.pos[0]).toBeCloseTo(8.15, 3)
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
