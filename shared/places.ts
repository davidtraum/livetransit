import { isRailStop } from './modes'
import type { ModeGroup, PlaceMatch } from './types'

interface Ranked {
  type: PlaceMatch['type']
  modes: readonly ModeGroup[]
}

/** Where a place goes in a list: stations first, then bus and tram stops, addresses and places last. */
export function placeRank(p: Ranked): number {
  if (p.type !== 'STOP') return 2
  return isRailStop(p.modes) ? 0 : 1
}

/**
 * Stations, then bus and tram stops, then addresses and places. Within each
 * group the given order (relevance, distance) is kept.
 */
export function orderPlaces<T extends Ranked>(places: readonly T[]): T[] {
  return [...places].sort((a, b) => placeRank(a) - placeRank(b))
}
