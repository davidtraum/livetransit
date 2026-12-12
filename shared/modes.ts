import type { ModeGroup } from './types'

/** Maps upstream (MOTIS/GTFS) modes to the groups we show. Everything else is dropped. */
const MODE_TO_GROUP: Record<string, ModeGroup> = {
  HIGHSPEED_RAIL: 'longdistance',
  LONG_DISTANCE: 'longdistance',
  NIGHT_RAIL: 'longdistance',
  REGIONAL_RAIL: 'regional',
  REGIONAL_FAST_RAIL: 'regional',
  RAIL: 'regional',
  SUBURBAN: 'suburban',
  SUBWAY: 'subway',
  METRO: 'subway',
  TRAM: 'tram',
  FUNICULAR: 'tram',
  CABLE_CAR: 'tram',
  BUS: 'bus',
  COACH: 'coach',
}

/** Upstream modes we can show, e.g. to restrict a connection search to them. */
export const SUPPORTED_UPSTREAM_MODES: readonly string[] = Object.keys(MODE_TO_GROUP)

export function toModeGroup(mode: string | undefined | null): ModeGroup | null {
  if (!mode) return null
  return MODE_TO_GROUP[mode] ?? null
}

/** Draw order: higher = on top. */
export const MODE_PRIORITY: Record<ModeGroup, number> = {
  longdistance: 7,
  regional: 6,
  suburban: 5,
  subway: 4,
  tram: 3,
  coach: 2,
  bus: 1,
}

export const ALL_MODE_GROUPS: ModeGroup[] = [
  'longdistance',
  'regional',
  'suburban',
  'subway',
  'tram',
  'bus',
  'coach',
]
