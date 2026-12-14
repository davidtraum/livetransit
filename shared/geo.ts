import { decodePolyline, type LonLat } from './polyline'
import type { VehicleSegment } from './types'

const EARTH_RADIUS = 6371008.8
const RAD = Math.PI / 180

/** Fast equirectangular distance in meters, accurate enough for stop-to-stop hops. */
export function distance(a: LonLat, b: LonLat): number {
  const x = (b[0] - a[0]) * RAD * Math.cos(((a[1] + b[1]) / 2) * RAD)
  const y = (b[1] - a[1]) * RAD
  return Math.sqrt(x * x + y * y) * EARTH_RADIUS
}

/** Initial bearing a -> b in degrees, 0 = north, clockwise. */
export function bearing(a: LonLat, b: LonLat): number {
  const lat1 = a[1] * RAD
  const lat2 = b[1] * RAD
  const dLon = (b[0] - a[0]) * RAD
  const y = Math.sin(dLon) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon)
  return (Math.atan2(y, x) / RAD + 360) % 360
}

/** A segment with its shape decoded and measured, ready for per-frame interpolation. */
export interface PreparedSegment {
  dep: number
  arr: number
  from: string
  to: string
  coords: LonLat[]
  /** cumulative distance at each coordinate, cum[0] = 0 */
  cum: number[]
  length: number
}

export function prepareSegment(seg: VehicleSegment, precision: number): PreparedSegment {
  let coords = decodePolyline(seg.poly, precision)
  if (coords.length === 0) coords = [[0, 0]]
  if (coords.length === 1) coords = [coords[0], coords[0]]
  const cum = [0]
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + distance(coords[i - 1], coords[i]))
  return { dep: seg.dep, arr: seg.arr, from: seg.from, to: seg.to, coords, cum, length: cum[cum.length - 1] }
}

/** Point at `meters` along the segment shape (clamped), plus the local bearing. */
export function pointAlong(seg: PreparedSegment, meters: number): { pos: LonLat; bearing: number } {
  const { coords, cum } = seg
  if (meters <= 0) return { pos: coords[0], bearing: bearing(coords[0], coords[1]) }
  if (meters >= seg.length) {
    const n = coords.length
    return { pos: coords[n - 1], bearing: bearing(coords[n - 2], coords[n - 1]) }
  }
  // binary search for the edge containing `meters`
  let lo = 0
  let hi = cum.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (cum[mid] <= meters) lo = mid
    else hi = mid
  }
  const edge = cum[hi] - cum[lo]
  const f = edge > 0 ? (meters - cum[lo]) / edge : 0
  const a = coords[lo]
  const b = coords[hi]
  return { pos: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], bearing: bearing(a, b) }
}

/** The part of the segment shape between two distances (meters from the start). */
export function sliceShape(seg: PreparedSegment, fromM: number, toM: number): LonLat[] {
  const start = pointAlong(seg, fromM).pos
  const end = pointAlong(seg, toM).pos
  const out: LonLat[] = [start]
  for (let i = 0; i < seg.coords.length; i++) {
    if (seg.cum[i] > fromM && seg.cum[i] < toM) out.push(seg.coords[i])
  }
  out.push(end)
  return out
}

export interface VehiclePosition {
  pos: LonLat
  bearing: number
  /** true while the vehicle is between departure and arrival of a segment */
  moving: boolean
  /** index of the segment the position belongs to */
  segment: number
  /** m/s, 0 while standing; null when the hop's times are too coarse to tell */
  speed: number | null
}

/** Hops this short have too coarse times (often whole minutes, or none at all) for a speed. */
const MIN_SPEED_DURATION = 30
/** Anything faster is a data error, e.g. a delay caught up within one hop. */
const MAX_SPEED = 400 / 3.6

/**
 * Average speed on a hop. Vehicles are moved along a hop at constant speed,
 * so this is exactly how fast the vehicle travels on the map.
 */
export function hopSpeed(seg: PreparedSegment): number | null {
  const dur = seg.arr - seg.dep
  if (dur < MIN_SPEED_DURATION) return null
  const v = seg.length / dur
  return v <= MAX_SPEED ? v : null
}

/** How long a vehicle stays visible at its last known stop after the data runs out. */
export const LINGER_AFTER_LAST_ARRIVAL = 90

/**
 * Where is the vehicle at time `t`? Segments must be sorted by departure.
 * Returns null when the vehicle has left the known data.
 */
export function positionAt(segs: PreparedSegment[], t: number): VehiclePosition | null {
  if (segs.length === 0) return null
  const first = segs[0]
  if (t < first.dep) {
    // waiting at the first known stop
    const p = pointAlong(first, 0)
    return { ...p, moving: false, segment: 0, speed: 0 }
  }
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]
    if (t <= s.arr) {
      if (t < s.dep) {
        // dwelling at the end of the previous segment (= start of this one)
        return { ...pointAlong(s, 0), moving: false, segment: i, speed: 0 }
      }
      const dur = s.arr - s.dep
      const f = dur > 0 ? (t - s.dep) / dur : 1
      return { ...pointAlong(s, f * s.length), moving: true, segment: i, speed: hopSpeed(s) }
    }
  }
  const last = segs[segs.length - 1]
  if (t - last.arr > LINGER_AFTER_LAST_ARRIVAL) return null
  return { ...pointAlong(last, last.length), moving: false, segment: segs.length - 1, speed: 0 }
}

/**
 * The first moment from `t` on at which `positionAt` has the vehicle standing
 * (at a stop, or at the end of its known data): `t` itself while it stands.
 */
export function nextStand(segs: readonly PreparedSegment[], t: number): number {
  if (segs.length === 0 || t < segs[0].dep) return t
  for (const s of segs) {
    if (t <= s.arr) return t < s.dep ? t : s.arr
  }
  return t
}

/** Closest point on segment ab to p, as fraction along ab and distance in meters. */
export function projectOnEdge(p: LonLat, a: LonLat, b: LonLat): { f: number; dist: number; point: LonLat } {
  // work in a local metric plane around p
  const k = Math.cos(p[1] * RAD)
  const ax = (a[0] - p[0]) * k
  const ay = a[1] - p[1]
  const bx = (b[0] - p[0]) * k
  const by = b[1] - p[1]
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  let f = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0
  f = Math.max(0, Math.min(1, f))
  const point: LonLat = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
  return { f, dist: distance(p, point), point }
}
