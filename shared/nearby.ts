import { distance } from './geo'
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
