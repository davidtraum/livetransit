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
   * But OTHER also holds trips the feed says nothing about, e.g. extra trains added in
   * realtime without a route: see toModeGroup, which tells them apart by the line name.
   */
  OTHER: 'monorail',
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

/** The upstream modes of some groups, e.g. to search connections only with them. */
export function upstreamModesFor(groups: readonly ModeGroup[]): string[] {
  const wanted = new Set(groups)
  // 'other' comes as upstream OTHER, like monorails
  if (wanted.has('other')) wanted.add('monorail')
  return SUPPORTED_UPSTREAM_MODES.filter((m) => wanted.has(MODE_TO_GROUP[m]))
}

/** "regional,bus" → the known groups in their usual order; null if a name is unknown. Empty or missing = all. */
export function parseModeGroups(param: string | null | undefined): ModeGroup[] | null {
  if (!param) return [...ALL_MODE_GROUPS]
  const names = param.split(',')
  if (names.some((n) => !(ALL_MODE_GROUPS as string[]).includes(n))) return null
  return ALL_MODE_GROUPS.filter((m) => names.includes(m))
}

/**
 * The group of an upstream mode. Pass the trip's line name where there is one: upstream OTHER
 * is a monorail only with a line name (the Schwebebahn is "60"); without one it is a trip the
 * feed says nothing about (an extra train added in realtime, say), shown as 'other'.
 * Without `line` (stops, where modes come without names) OTHER stays a monorail.
 */
export function toModeGroup(mode: string | undefined | null, line?: string | null): ModeGroup | null {
  if (!mode) return null
  if (mode === 'OTHER' && line !== undefined && !line?.trim()) return 'other'
  return MODE_TO_GROUP[mode] ?? null
}

/** Draw order: higher = on top. */
export const MODE_PRIORITY: Record<ModeGroup, number> = {
  longdistance: 8,
  regional: 7,
  suburban: 6,
  subway: 5,
  monorail: 4,
  other: 4,
  tram: 3,
  coach: 2,
  bus: 1,
}

export const ALL_MODE_GROUPS: ModeGroup[] = [
  'longdistance',
  'regional',
  'suburban',
  'subway',
  'monorail',
  'tram',
  'bus',
  'coach',
  'other',
]

/** Long-distance vehicles (ICE/IC, Fernbus): left out when searching with local and regional transport only. */
export const LONG_DISTANCE_MODE_GROUPS: readonly ModeGroup[] = ['longdistance', 'coach']

/** Local and regional transport only ("Nahverkehr"), e.g. what a regional ticket covers. */
export const REGIONAL_MODE_GROUPS: ModeGroup[] = ALL_MODE_GROUPS.filter((m) => !LONG_DISTANCE_MODE_GROUPS.includes(m))

/** Vehicle classes on their own track: their stations are stations ("Gl."), not stops ("Steig"). */
export const RAIL_MODE_GROUPS: ReadonlySet<ModeGroup> = new Set(['longdistance', 'regional', 'suburban', 'subway', 'monorail'])

/** A station with trains, S-Bahn, U-Bahn or the like, as opposed to a bus or tram stop. */
export const isRailStop = (modes: readonly ModeGroup[]) => modes.some((m) => RAIL_MODE_GROUPS.has(m))
