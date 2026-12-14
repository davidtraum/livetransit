import { distance } from './geo'
import { placeRank } from './places'
import type { StopMarker } from './types'

export interface NearbyStop {
  stop: StopMarker
  /** meters, as the crow flies */
  distance: number
}

/**
 * The stations closest to a point, nearest first: at most `limit`, none
 * further away than `radius` meters. A station listed in several tiles counts once.
 */
export function nearestStops(
  stops: Iterable<StopMarker>,
  from: { lat: number; lon: number },
  radius: number,
  limit: number,
): NearbyStop[] {
  const best = new Map<string, NearbyStop>()
  for (const stop of stops) {
    if (best.has(stop.id)) continue
    const d = distance([from.lon, from.lat], [stop.lon, stop.lat])
    if (d <= radius) best.set(stop.id, { stop, distance: d })
  }
  return [...best.values()]
    .sort((a, b) => a.distance - b.distance || b.stop.importance - a.stop.importance)
    .slice(0, limit)
}

/** Stations first, then bus and tram stops; within each, in the order given (nearest first). */
export function stationsFirst(stops: readonly NearbyStop[]): NearbyStop[] {
  const rank = (n: NearbyStop) => placeRank({ type: 'STOP', modes: n.stop.modes })
  return [...stops].sort((a, b) => rank(a) - rank(b))
}

/**
 * The box a map shows for the stations around a point: the point and every
 * station, as [[west, south], [east, north]].
 */
export function nearbyBounds(
  from: { lat: number; lon: number },
  stops: readonly NearbyStop[],
): [[number, number], [number, number]] {
  let west = from.lon
  let east = from.lon
  let south = from.lat
  let north = from.lat
  for (const { stop } of stops) {
    west = Math.min(west, stop.lon)
    east = Math.max(east, stop.lon)
    south = Math.min(south, stop.lat)
    north = Math.max(north, stop.lat)
  }
  return [
    [west, south],
    [east, north],
  ]
}
