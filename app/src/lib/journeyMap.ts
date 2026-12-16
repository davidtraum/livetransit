import { decodePolyline, type LonLat } from '@shared/polyline'
import type { Journey, JourneyStop, ModeGroup, TripDetails, TripStop } from '@shared/types'
import { isRide, rideSpan, sameStop, type TripsById } from '@shared/journey'

/*
 * The journey you are on, drawn on the map ("Fahrt" › "Karte"): every ride
 * along the real tracks (from the live data of its vehicle), the stations
 * where you get on, change and get off, the stops in between and the walks
 * from one station to another. Pure logic, no Vue, so it can be tested.
 */

export type StationRole = 'start' | 'change' | 'end'

/** Where a ride reaches or leaves a station: the leg and its stop. */
export interface StationRide {
  leg: number
  stop: JourneyStop
}

/**
 * A station where the journey gets on or off a vehicle. Changing at one
 * station is one station (arriving and leaving); changing with a walk to
 * another station is two, one with `arr` only and one with `dep` only.
 */
export interface JourneyStation {
  /** stays the same while delays change */
  key: string
  name: string
  role: StationRole
  /** arriving by ride; null at the start */
  arr: StationRide | null
  /** leaving by ride; null at the end */
  dep: StationRide | null
}

/** The stations of a journey in order: start, the changes, the end of the last ride. */
export function journeyStations(j: Journey): JourneyStation[] {
  const rides = j.legs.flatMap((l, leg) => (isRide(l) ? [{ leg, ride: l }] : []))
  const out: JourneyStation[] = []
  rides.forEach(({ leg, ride }, n) => {
    const prev = out[out.length - 1]
    const dep = { leg, stop: ride.from }
    if (n === 0) out.push({ key: `${leg}d`, name: ride.from.name, role: 'start', arr: null, dep })
    else if (prev?.arr && !prev.dep && sameStop(prev.arr.stop, ride.from)) prev.dep = dep
    else out.push({ key: `${leg}d`, name: ride.from.name, role: 'change', arr: null, dep })
    out.push({ key: `${leg}a`, name: ride.to.name, role: n === rides.length - 1 ? 'end' : 'change', arr: { leg, stop: ride.to }, dep: null })
  })
  return out
}

/** Seconds between arriving at a station and leaving it again (changing); null where it cannot be told. */
export function stationStay(s: JourneyStation, next: JourneyStation | undefined): number | null {
  const arr = s.arr?.stop
  const dep = s.dep?.stop ?? (s.role === 'change' && !s.dep ? next?.dep?.stop : undefined)
  const a = arr ? (arr.time ?? arr.scheduled) : null
  const d = dep ? (dep.time ?? dep.scheduled) : null
  return a != null && d != null ? Math.max(0, d - a) : null
}

/** A line on the map: part of a ride (`mode` set) or a walk from one station to another. */
export interface ShapeLine {
  kind: 'ride' | 'walk'
  coords: LonLat[]
  mode: ModeGroup | null
  /** already behind you */
  past: boolean
  /** the leg it belongs to (for a walk: the ride after it) */
  leg: number
}

/** A point on the map: a station of the journey (`station` set) or a stop on the way. */
export interface ShapePoint {
  kind: StationRole | 'stop'
  coord: LonLat
  name: string
  mode: ModeGroup
  past: boolean
  cancelled: boolean
  /** key of the station (see `JourneyStation`); null for stops on the way */
  station: string | null
}

export interface JourneyShape {
  lines: ShapeLine[]
  points: ShapePoint[]
  /** where each station is, by key; missing where the live data of its rides is not there */
  at: Record<string, LonLat>
  /** the corners of each ride's route, by leg */
  rides: Record<number, [LonLat, LonLat]>
  /** rides that cannot be drawn: the live data of their vehicle is missing or does not fit */
  missing: number[]
  /** south-west and north-east corner of everything drawn; null = nothing to draw */
  bounds: [LonLat, LonLat] | null
}

const coordOf = (s: TripStop): LonLat => [s.lon, s.lat]
const arrivesAt = (s: TripStop) => s.arr ?? s.scheduledArr ?? s.dep ?? s.scheduledDep
const leavesAt = (s: TripStop) => s.dep ?? s.scheduledDep ?? s.arr ?? s.scheduledArr
const timeOf = (s: JourneyStop) => s.time ?? s.scheduled

/** The hop from stop `k` to `k + 1` along the tracks; a straight line where the data has no shape for it. */
function hop(trip: TripDetails, k: number): LonLat[] {
  const a = trip.stops[k]
  const b = trip.stops[k + 1]
  // segments[k] goes stops[k] -> stops[k + 1], unless the data had to leave one out
  const seg = trip.segments[k]?.from === a.name && trip.segments[k]?.to === b.name ? trip.segments[k] : undefined
  if (seg) {
    try {
      const coords = decodePolyline(seg.poly, trip.precision)
      if (coords.length >= 2) return coords
    } catch {
      /* broken shape: straight line */
    }
  }
  return [coordOf(a), coordOf(b)]
}

function cornersOf(coords: readonly LonLat[]): [LonLat, LonLat] | null {
  if (!coords.length) return null
  let [w, s] = coords[0]
  let [e, n] = coords[0]
  for (const [lon, lat] of coords) {
    w = Math.min(w, lon)
    e = Math.max(e, lon)
    s = Math.min(s, lat)
    n = Math.max(n, lat)
  }
  return [
    [w, s],
    [e, n],
  ]
}

/**
 * What to draw for a journey: its rides along the tracks of their vehicles
 * (`trips`, the live data), the stations and stops with what is behind you at
 * `now` greyed out, and the walks between two stations.
 */
export function journeyShape(j: Journey, trips: TripsById, now: number): JourneyShape {
  const lines: ShapeLine[] = []
  const stops: ShapePoint[] = []
  const rides: Record<number, [LonLat, LonLat]> = {}
  const missing: number[] = []
  /** the run of each ride's vehicle and where the ride gets on and off it, by leg */
  const spans = new Map<number, { trip: TripDetails; board: number; alight: number }>()
  const passed = (t: number | null) => t != null && t <= now

  j.legs.forEach((leg, i) => {
    if (!isRide(leg)) return
    const trip = trips[leg.tripId]
    const span = trip && rideSpan(leg, trip)
    if (!trip || !span) {
      missing.push(i)
      return
    }
    spans.set(i, { trip, ...span })
    const all: LonLat[] = []
    for (let k = span.board; k < span.alight; k++) {
      const coords = hop(trip, k)
      all.push(...coords)
      lines.push({ kind: 'ride', coords, mode: leg.mode, past: passed(arrivesAt(trip.stops[k + 1])), leg: i })
    }
    for (let k = span.board + 1; k < span.alight; k++) {
      const s = trip.stops[k]
      stops.push({ kind: 'stop', coord: coordOf(s), name: s.name, mode: leg.mode, past: passed(leavesAt(s)), cancelled: s.cancelled, station: null })
    }
    const corners = cornersOf(all)
    if (corners) rides[i] = corners
  })

  const stations = journeyStations(j)
  const at: Record<string, LonLat> = {}
  const points: ShapePoint[] = []
  stations.forEach((s) => {
    const arr = s.arr && spans.get(s.arr.leg)
    const dep = s.dep && spans.get(s.dep.leg)
    const stop = arr ? arr.trip.stops[arr.alight] : dep ? dep.trip.stops[dep.board] : null
    if (!stop) return
    at[s.key] = coordOf(stop)
    const ride = j.legs[(s.dep ?? s.arr)!.leg]
    points.push({
      kind: s.role,
      coord: coordOf(stop),
      name: s.name,
      mode: isRide(ride) ? ride.mode : 'regional',
      // left again (or, at the end, arrived)
      past: passed(timeOf((s.dep ?? s.arr)!.stop)),
      cancelled: !!(s.dep ?? s.arr)?.stop.cancelled,
      station: s.key,
    })
  })

  // walks from the station a ride is left at to another one where the next is boarded
  stations.forEach((s, n) => {
    const next = stations[n + 1]
    if (!s.arr || s.dep || !next?.dep || next.arr) return
    const a = at[s.key]
    const b = at[next.key]
    if (!a || !b || (a[0] === b[0] && a[1] === b[1])) return
    lines.push({ kind: 'walk', coords: [a, b], mode: null, past: passed(timeOf(next.dep.stop)), leg: next.dep.leg })
  })

  const bounds = cornersOf([...lines.flatMap((l) => l.coords), ...points.map((p) => p.coord)])
  // stations on top of the stops on the way
  return { lines, points: [...stops, ...points], at, rides, missing, bounds }
}
