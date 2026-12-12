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
  /*
   * Monorails (GTFS 12 / 405) end up as OTHER upstream: Transitous sets the Wuppertal
   * Schwebebahn, the Dortmund H-Bahn and the Düsseldorf SkyTrain to 405 on purpose.
   * They run like a subway on their own track. Upstream OTHER also holds rarities
   * such as elevators; those show up as subway too.
   */
  OTHER: 'subway',
  TRAM: 'tram',
  FUNICULAR: 'tram',
  /** cable cars and gondolas */
  AERIAL_LIFT: 'tram',
  /** deprecated upstream name, the v6 API sends AERIAL_LIFT */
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
