import { LINGER_AFTER_LAST_ARRIVAL, distance, projectOnEdge, type PreparedSegment } from './geo'
import type { LonLat } from './polyline'

/** Where a GPS fix lies on a vehicle's route, and how that compares with the timetable. */
export interface RouteMatch {
  /** index of the segment (stop-to-stop hop) the fix belongs to */
  segment: number
  /** meters from the start of that segment */
  along: number
  /** meters between the fix and the route */
  distance: number
  /** closest point on the route */
  point: LonLat
  /**
   * Seconds the vehicle is behind the times the segments say (negative = ahead).
   * 0 when the fix sits at a stop while the vehicle is due to stand there.
   */
  lag: number
}

/** Hops within this distance of the closest one are all considered (routes that run past a place twice). */
const CANDIDATE_SLACK = 40
/** A fix this close to the end of a hop counts as being at the stop. */
const AT_STOP = 25

export interface MatchOptions {
  /** hops within this distance of the closest one are all considered (meters) */
  slack?: number
  /** a position this close to the end of a hop counts as being at the stop (meters) */
  atStop?: number
}

/**
 * Projects a position onto the route and works out how late the vehicle is if
 * it is at that position at time `t`. When the route passes the place more
 * than once (loops, out-and-back lines), the pass that fits the timetable best wins.
 */
export function matchToRoute(
  segs: readonly PreparedSegment[],
  p: LonLat,
  t: number,
  { slack = CANDIDATE_SLACK, atStop = AT_STOP }: MatchOptions = {},
): RouteMatch | null {
  if (segs.length === 0) return null
  const closest = segs.map((s) => closestOnSegment(s, p))
  const min = Math.min(...closest.map((c) => c.distance))

  let best: RouteMatch | null = null
  for (let i = 0; i < segs.length; i++) {
    const c = closest[i]
    if (c.distance > min + slack) continue
    const lag = lagAt(segs, i, c.along, t, atStop)
    if (!best || Math.abs(lag) < Math.abs(best.lag)) best = { segment: i, along: c.along, distance: c.distance, point: c.point, lag }
  }
  return best
}

function closestOnSegment(s: PreparedSegment, p: LonLat): { along: number; distance: number; point: LonLat } {
  let best = { along: 0, distance: distance(p, s.coords[0]), point: s.coords[0] }
  for (let i = 1; i < s.coords.length; i++) {
    const r = projectOnEdge(p, s.coords[i - 1], s.coords[i])
    if (r.dist < best.distance) best = { along: s.cum[i - 1] + r.f * (s.cum[i] - s.cum[i - 1]), distance: r.dist, point: r.point }
  }
  return best
}

/** Lag of a vehicle seen `along` meters into segment `i` at time `t`. */
function lagAt(segs: readonly PreparedSegment[], i: number, along: number, t: number, atStop: number): number {
  const s = segs[i]
  let from: number
  let to: number
  if (along <= atStop) {
    // at the stop the hop starts from: due there from the previous arrival until departure
    from = i > 0 ? Math.min(segs[i - 1].arr, s.dep) : -Infinity
    to = s.dep
  } else if (along >= s.length - atStop) {
    from = s.arr
    to = i < segs.length - 1 ? Math.max(segs[i + 1].dep, s.arr) : s.arr + LINGER_AFTER_LAST_ARRIVAL
  } else {
    // vehicles travel a hop at constant speed (see positionAt)
    from = to = s.dep + (along / s.length) * (s.arr - s.dep)
  }
  if (t < from) return t - from
  if (t > to) return t - to
  return 0
}

/** For `secondsAhead`: only the closest pass by a place counts, and a stop only at the stop itself. */
const EXACT: MatchOptions = { slack: 5, atStop: 1 }

/**
 * How many seconds of its run `p` lies ahead of where a vehicle that keeps to
 * the segments' times is at `t` (negative: behind it; 0 while it is there),
 * null when `p` is farther than `maxDistance` meters from the route.
 */
export function secondsAhead(segs: readonly PreparedSegment[], p: LonLat, t: number, maxDistance: number): number | null {
  const m = matchToRoute(segs, p, t, EXACT)
  if (!m || m.distance > maxDistance) return null
  return m.lag === 0 ? 0 : -m.lag
}
