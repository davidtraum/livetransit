import { describe, expect, it } from 'vitest'
import { encodePolyline, type LonLat } from '../shared/polyline'
import type { JourneyLeg, JourneyStop, JourneyTransitLeg, ModeGroup, TripDetails, TripStop } from '../shared/types'
import { journeyOf } from '../app/src/lib/journey'
import { journeyShape, journeyStations, stationStay } from '../app/src/lib/journeyMap'

const T = 1_800_000_000
const min = (m: number) => T + m * 60
const PRECISION = 6

function tripStop(id: string, name: string, lon: number, lat: number, arr: number | null, dep: number | null): TripStop {
  return { id, name, lat, lon, arr, dep, scheduledArr: arr, scheduledDep: dep, track: null, cancelled: false }
}

/** A vehicle's run; every hop bends through a point halfway, so the shape is told apart from a straight line. */
function trip(id: string, mode: ModeGroup, stops: TripStop[]): TripDetails {
  const segments = stops.slice(0, -1).map((a, i) => {
    const b = stops[i + 1]
    const mid: LonLat = [(a.lon + b.lon) / 2 + 0.01, (a.lat + b.lat) / 2]
    const coords: LonLat[] = [[a.lon, a.lat], mid, [b.lon, b.lat]]
    return { dep: a.dep ?? 0, arr: b.arr ?? 0, from: a.name, to: b.name, poly: encodePolyline(coords, PRECISION) }
  })
  return {
    id,
    line: id.toUpperCase(),
    mode,
    color: null,
    textColor: null,
    headsign: stops[stops.length - 1].name,
    operator: null,
    realtime: true,
    cancelled: false,
    stops,
    segments,
    precision: PRECISION,
    generatedAt: T,
  }
}

function stop(name: string, time: number, id?: string): JourneyStop {
  return { ...(id ? { id } : {}), name, time, scheduled: time, track: null, trackChanged: false, cancelled: false }
}

function ride(tripId: string, mode: ModeGroup, from: JourneyStop, to: JourneyStop): JourneyTransitLeg {
  return {
    kind: 'transit',
    tripId,
    line: tripId.toUpperCase(),
    mode,
    headsign: to.name,
    operator: null,
    realtime: true,
    cancelled: false,
    from,
    to,
    intermediate: [],
    runStart: from.time,
    runEnd: to.time,
  }
}

const walk = (dep: number, arr: number, from: string | null, to: string | null): JourneyLeg => ({ kind: 'walk', from, to, dep, arr, distance: null })

/** Frankfurt → Darmstadt → Mannheim → Stuttgart; the journey rides it from Frankfurt to Mannheim. */
const ICE = trip('ice', 'longdistance', [
  tripStop('F', 'Frankfurt Hbf', 8.66, 50.1, null, min(0)),
  tripStop('DA', 'Darmstadt Hbf', 8.63, 49.87, min(15), min(16)),
  tripStop('M1', 'Mannheim Hbf', 8.47, 49.48, min(40), min(42)),
  tripStop('S', 'Stuttgart Hbf', 9.18, 48.78, min(80), null),
])

/** Mannheim (another platform) → Schwetzingen → Karlsruhe. */
const RE = trip('re', 'regional', [
  tripStop('M2', 'Mannheim Hbf', 8.4695, 49.4795, null, min(50)),
  tripStop('SW', 'Schwetzingen', 8.57, 49.38, min(60), min(61)),
  tripStop('KA', 'Karlsruhe Hbf', 8.4, 49.0, min(80), null),
])

/** A bus from the bus station next to Mannheim Hbf instead. */
const BUS = trip('bus', 'bus', [
  tripStop('Z', 'Mannheim ZOB', 8.475, 49.476, null, min(52)),
  tripStop('KA', 'Karlsruhe Hbf', 8.4, 49.0, min(95), null),
])

/** Walk from an address, ICE to Mannheim, change at the same station, RE to Karlsruhe. */
const changeAtStation = () =>
  journeyOf([
    walk(min(-8), min(0), null, 'Frankfurt Hbf'),
    ride('ice', 'longdistance', stop('Frankfurt Hbf', min(0), 'F'), stop('Mannheim Hbf', min(40), 'M1')),
    walk(min(40), min(43), 'Mannheim Hbf', 'Mannheim Hbf'),
    ride('re', 'regional', stop('Mannheim Hbf', min(50), 'M2'), stop('Karlsruhe Hbf', min(80), 'KA')),
  ])

/** ICE to Mannheim Hbf, a walk to the bus station, the bus to Karlsruhe. */
const changeWithWalk = () =>
  journeyOf([
    ride('ice', 'longdistance', stop('Frankfurt Hbf', min(0), 'F'), stop('Mannheim Hbf', min(40), 'M1')),
    walk(min(40), min(46), 'Mannheim Hbf', 'Mannheim ZOB'),
    ride('bus', 'bus', stop('Mannheim ZOB', min(52), 'Z'), stop('Karlsruhe Hbf', min(95), 'KA')),
  ])

describe('journeyStations', () => {
  it('has a start and an end for a single ride', () => {
    const j = journeyOf([ride('ice', 'longdistance', stop('Frankfurt Hbf', min(0), 'F'), stop('Mannheim Hbf', min(40), 'M1'))])
    expect(journeyStations(j).map((s) => [s.name, s.role, !!s.arr, !!s.dep])).toEqual([
      ['Frankfurt Hbf', 'start', false, true],
      ['Mannheim Hbf', 'end', true, false],
    ])
  })

  it('makes one station of a change at the same station, even from another platform', () => {
    const stations = journeyStations(changeAtStation())
    expect(stations.map((s) => [s.name, s.role])).toEqual([
      ['Frankfurt Hbf', 'start'],
      ['Mannheim Hbf', 'change'],
      ['Karlsruhe Hbf', 'end'],
    ])
    const change = stations[1]
    expect(change.arr?.stop.id).toBe('M1')
    expect(change.dep?.stop.id).toBe('M2')
    // the legs of the rides around it (the walks before and in between count too)
    expect([change.arr?.leg, change.dep?.leg]).toEqual([1, 3])
  })

  it('keeps two stations where the change is a walk to another one', () => {
    const stations = journeyStations(changeWithWalk())
    expect(stations.map((s) => [s.name, s.role, !!s.arr, !!s.dep])).toEqual([
      ['Frankfurt Hbf', 'start', false, true],
      ['Mannheim Hbf', 'change', true, false],
      ['Mannheim ZOB', 'change', false, true],
      ['Karlsruhe Hbf', 'end', true, false],
    ])
  })

  it('keeps the keys while delays change', () => {
    const late = changeAtStation()
    const ice = late.legs[1] as JourneyTransitLeg
    late.legs[1] = { ...ice, to: { ...ice.to, time: min(47) } }
    expect(journeyStations(late).map((s) => s.key)).toEqual(journeyStations(changeAtStation()).map((s) => s.key))
  })

  it('has none for a journey without rides', () => {
    expect(journeyStations(journeyOf([walk(min(0), min(10), null, null)]))).toEqual([])
  })
})

describe('stationStay', () => {
  it('is the time between arriving and leaving again', () => {
    const [, change] = journeyStations(changeAtStation())
    expect(stationStay(change, undefined)).toBe(10 * 60)
  })

  it('counts up to the next ride where the change is a walk to another station', () => {
    const stations = journeyStations(changeWithWalk())
    expect(stationStay(stations[1], stations[2])).toBe(12 * 60)
  })

  it('takes the live times', () => {
    const j = changeAtStation()
    const ice = j.legs[1] as JourneyTransitLeg
    j.legs[1] = { ...ice, to: { ...ice.to, time: min(46) } }
    expect(stationStay(journeyStations(j)[1], undefined)).toBe(4 * 60)
  })

  it('is unknown at the start', () => {
    const [start] = journeyStations(changeAtStation())
    expect(stationStay(start, undefined)).toBeNull()
  })
})

describe('journeyShape', () => {
  const trips = { ice: ICE, re: RE, bus: BUS }

  it('draws each ride from where it is boarded to where it is left, along the tracks', () => {
    const shape = journeyShape(changeAtStation(), trips, min(-10))
    const rides = shape.lines.filter((l) => l.kind === 'ride')
    // ICE: Frankfurt → Darmstadt → Mannheim (not on to Stuttgart); RE: Mannheim → Schwetzingen → Karlsruhe
    expect(rides.map((l) => [l.leg, l.mode])).toEqual([
      [1, 'longdistance'],
      [1, 'longdistance'],
      [3, 'regional'],
      [3, 'regional'],
    ])
    expect(rides[0].coords).toHaveLength(3)
    expect(rides[0].coords[0]).toEqual([8.66, 50.1])
    expect(rides[1].coords[2]).toEqual([8.47, 49.48])
    expect(shape.missing).toEqual([])
  })

  it('has the stops on the way and the stations, stations last', () => {
    const shape = journeyShape(changeAtStation(), trips, min(-10))
    expect(shape.points.map((p) => [p.kind, p.name])).toEqual([
      ['stop', 'Darmstadt Hbf'],
      ['stop', 'Schwetzingen'],
      ['start', 'Frankfurt Hbf'],
      ['change', 'Mannheim Hbf'],
      ['end', 'Karlsruhe Hbf'],
    ])
    // the change is where the first ride arrives
    expect(shape.at[shape.points[3].station!]).toEqual([8.47, 49.48])
    expect(shape.points.find((p) => p.kind === 'end')?.mode).toBe('regional')
  })

  it('greys out what lies behind', () => {
    const shape = journeyShape(changeAtStation(), trips, min(20))
    expect(shape.lines.filter((l) => l.kind === 'ride').map((l) => l.past)).toEqual([true, false, false, false])
    expect(shape.points.map((p) => [p.name, p.past])).toEqual([
      ['Darmstadt Hbf', true],
      ['Schwetzingen', false],
      ['Frankfurt Hbf', true],
      ['Mannheim Hbf', false],
      ['Karlsruhe Hbf', false],
    ])
  })

  it('draws the walk from one station to another, not within one', () => {
    expect(journeyShape(changeAtStation(), trips, min(0)).lines.filter((l) => l.kind === 'walk')).toEqual([])
    const walks = journeyShape(changeWithWalk(), trips, min(0)).lines.filter((l) => l.kind === 'walk')
    expect(walks).toEqual([{ kind: 'walk', coords: [[8.47, 49.48], [8.475, 49.476]], mode: null, past: false, leg: 2 }])
  })

  it('knows the corners of each ride and of everything', () => {
    const shape = journeyShape(changeAtStation(), trips, min(0))
    expect(shape.rides[1]).toEqual([
      [8.47, 49.48],
      [8.66, 50.1],
    ])
    // Karlsruhe in the south-west, Frankfurt in the north-east
    expect(shape.bounds).toEqual([
      [8.4, 49.0],
      [8.66, 50.1],
    ])
  })

  it('leaves out rides without live data, and stations only they could place', () => {
    const shape = journeyShape(changeAtStation(), { ice: ICE }, min(0))
    expect(shape.missing).toEqual([3])
    expect(shape.lines.every((l) => l.leg === 1)).toBe(true)
    expect(shape.points.map((p) => p.name)).toEqual(['Darmstadt Hbf', 'Frankfurt Hbf', 'Mannheim Hbf'])
    expect(journeyShape(changeAtStation(), {}, min(0))).toMatchObject({ lines: [], points: [], missing: [1, 3], bounds: null })
  })

  it('places a change by the ride leaving it when the one arriving is missing', () => {
    const shape = journeyShape(changeAtStation(), { re: RE }, min(0))
    const change = shape.points.find((p) => p.kind === 'change')
    expect(change?.coord).toEqual([8.4695, 49.4795])
  })

  it('draws a straight line where the data has no shape for a hop', () => {
    // the hop Darmstadt → Mannheim got lost: the next segment slides into its place
    const gappy: TripDetails = { ...ICE, segments: [ICE.segments[0], ICE.segments[2]] }
    const lines = journeyShape(changeAtStation(), { ice: gappy, re: RE }, min(0)).lines.filter((l) => l.leg === 1)
    expect(lines.map((l) => l.coords.length)).toEqual([3, 2])
    expect(lines[1].coords).toEqual([
      [8.63, 49.87],
      [8.47, 49.48],
    ])
  })
})
