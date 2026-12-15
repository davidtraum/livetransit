import { projectOnEdge } from '../../shared/geo'
import { toModeGroup } from '../../shared/modes'
import { decodePolyline, encodePolyline, type LonLat } from '../../shared/polyline'
import type { TripDetails, TripStop, VehicleSegment } from '../../shared/types'
import { normalizeColor, toEpoch, type UpItinerary, type UpLeg, type UpPlace } from './upstream'

const OUT_PRECISION = 5

function toStop(p: UpPlace): TripStop {
  return {
    id: p.stopId ?? null,
    name: p.name,
    lat: p.lat,
    lon: p.lon,
    arr: toEpoch(p.arrival),
    dep: toEpoch(p.departure),
    scheduledArr: toEpoch(p.scheduledArrival),
    scheduledDep: toEpoch(p.scheduledDeparture),
    track: p.track ?? p.scheduledTrack ?? null,
    trackChanged: !!p.track && !!p.scheduledTrack && p.track !== p.scheduledTrack,
    cancelled: p.cancelled ?? false,
  }
}

interface Cut {
  edge: number
  point: LonLat
}

/** A pass of the shape by a stop counts if it gets this close to the closest one (meters). */
const PASS_SLACK = 60
/** A pass is over once the shape is this much farther from the stop than at its closest point so far. */
const PASS_END = 25

/**
 * Finds where each stop sits on the shape. Searches forward only. When the line
 * passes a stop more than once (loops, out-and-back lines), the earliest pass
 * that is nearly as close as the best one wins, so a stop does not jump ahead.
 * Within that pass the stop sits at the closest point: the shape leading up to
 * the stop also comes within the slack, and cutting there would put the stop
 * (and every vehicle on the hop) up to PASS_SLACK meters short of where it is.
 */
function cutShape(coords: LonLat[], stops: TripStop[]): Cut[] {
  const cuts: Cut[] = []
  let start = 0
  for (const stop of stops) {
    const p: LonLat = [stop.lon, stop.lat]
    if (coords.length < 2) {
      cuts.push({ edge: 0, point: p })
      continue
    }
    const candidates: { edge: number; dist: number; point: LonLat }[] = []
    let best = Infinity
    for (let e = start; e < coords.length - 1; e++) {
      const r = projectOnEdge(p, coords[e], coords[e + 1])
      candidates.push({ edge: e, dist: r.dist, point: r.point })
      if (r.dist < best) best = r.dist
    }
    let pick: (typeof candidates)[number] | undefined
    for (const c of candidates) {
      if (!pick) {
        if (c.dist <= best + PASS_SLACK) pick = c
        continue
      }
      // the shape has moved on from the first pass by the stop
      if (c.dist > best + PASS_SLACK || c.dist > pick.dist + PASS_END) break
      if (c.dist < pick.dist) pick = c
    }
    pick ??= candidates[candidates.length - 1]
    // a shape far away from the stop is useless here; fall back to the stop itself
    cuts.push({ edge: pick.edge, point: pick.dist > 2000 ? p : pick.point })
    start = pick.edge
  }
  return cuts
}

function buildSegments(leg: UpLeg, stops: TripStop[]): VehicleSegment[] {
  let coords: LonLat[] = []
  if (leg.legGeometry?.points) {
    try {
      coords = decodePolyline(leg.legGeometry.points, leg.legGeometry.precision)
    } catch {
      coords = []
    }
  }
  const cuts = cutShape(coords, stops)
  const segments: VehicleSegment[] = []
  for (let i = 0; i < stops.length - 1; i++) {
    const a = cuts[i]
    const b = cuts[i + 1]
    const pts: LonLat[] = [a.point]
    if (coords.length >= 2 && b.edge > a.edge) pts.push(...coords.slice(a.edge + 1, b.edge + 1))
    pts.push(b.point)
    const clean = pts.filter((p, j) => j === 0 || p[0] !== pts[j - 1][0] || p[1] !== pts[j - 1][1])
    if (clean.length === 1) clean.push(clean[0])

    const from = stops[i]
    const to = stops[i + 1]
    const dep = from.dep ?? from.scheduledDep ?? from.arr ?? from.scheduledArr
    const arr = to.arr ?? to.scheduledArr ?? to.dep ?? to.scheduledDep
    if (dep === null || arr === null) continue
    segments.push({ dep, arr, from: from.name, to: to.name, poly: encodePolyline(clean, OUT_PRECISION) })
  }
  return segments
}

const lineOf = (l: { displayName?: string; routeShortName?: string }) => (l.displayName || l.routeShortName || '').trim()

export function buildTripDetails(tripId: string, it: UpItinerary): TripDetails | null {
  const legs = it.legs.filter((l) => toModeGroup(l.mode, lineOf(l)))
  if (legs.length === 0) return null
  const first = legs[0]

  const stops: TripStop[] = []
  const segments: VehicleSegment[] = []
  for (const leg of legs) {
    const legStops = [leg.from, ...(leg.intermediateStops ?? []), leg.to].map(toStop)
    segments.push(...buildSegments(leg, legStops))
    if (stops.length > 0) {
      // interlined legs share the transfer stop: keep arrival of the first, departure of the second
      const shared = legStops.shift()!
      const prev = stops[stops.length - 1]
      prev.dep = shared.dep
      prev.scheduledDep = shared.scheduledDep
    }
    stops.push(...legStops)
  }

  return {
    id: tripId,
    line: lineOf(first) || '?',
    mode: toModeGroup(first.mode, lineOf(first))!,
    color: normalizeColor(first.routeColor),
    textColor: normalizeColor(first.routeTextColor),
    headsign: first.headsign?.trim() || stops[stops.length - 1]?.name || null,
    operator: first.agencyName?.trim() || null,
    realtime: legs.some((l) => l.realTime),
    cancelled: legs.every((l) => l.cancelled),
    stops,
    segments,
    precision: OUT_PRECISION,
    generatedAt: Math.floor(Date.now() / 1000),
  }
}
