/**
 * Types shared between the Cloudflare Worker (producer) and the app (consumer).
 * All timestamps are unix epoch seconds (UTC).
 */

/** Coarse vehicle categories the app knows how to render. */
export type ModeGroup =
  | 'longdistance'
  | 'regional'
  | 'suburban'
  | 'subway'
  | 'tram'
  | 'bus'
  | 'coach'

/** One stop-to-stop hop of a vehicle, with the shape it travels along. */
export interface VehicleSegment {
  /** departure from `from` (realtime if available) */
  dep: number
  /** arrival at `to` (realtime if available) */
  arr: number
  from: string
  to: string
  /** Google encoded polyline; precision given by the enclosing response */
  poly: string
}

export interface Vehicle {
  /** trip id, stable for the whole run of the vehicle */
  id: string
  /** display name, e.g. "S6", "ICE 593", "50" */
  line: string
  mode: ModeGroup
  /** route color as hex without '#', if the feed has one */
  color: string | null
  /** delay in seconds, null if there is no realtime data */
  delay: number | null
  segments: VehicleSegment[]
}

/** Vehicles of one slippy-map tile for a short time window. */
export interface VehicleTile {
  z: number
  x: number
  y: number
  /** polyline precision of all segments in this tile */
  precision: number
  generatedAt: number
  /** start/end of the time window the segments cover */
  windowStart: number
  windowEnd: number
  vehicles: Vehicle[]
}

export interface TripStop {
  id: string | null
  name: string
  lat: number
  lon: number
  arr: number | null
  dep: number | null
  scheduledArr: number | null
  scheduledDep: number | null
  track: string | null
  cancelled: boolean
}

/** Full run of a single vehicle, used for live tracking. */
export interface TripDetails {
  id: string
  line: string
  mode: ModeGroup
  color: string | null
  textColor: string | null
  headsign: string | null
  operator: string | null
  realtime: boolean
  cancelled: boolean
  stops: TripStop[]
  /** stop-to-stop segments along the real shape, segments[i] goes stops[i] -> stops[i+1] */
  segments: VehicleSegment[]
  precision: number
  generatedAt: number
}

export interface PlaceMatch {
  id: string
  name: string
  type: 'STOP' | 'ADDRESS' | 'PLACE'
  lat: number
  lon: number
  /** town / district for disambiguation */
  area: string | null
  modes: ModeGroup[]
}

export interface ApiError {
  error: string
}

/** A stop as seen by a journey: one time (departure or arrival, depending on where it is used). */
export interface JourneyStop {
  name: string
  /** realtime if available, otherwise scheduled */
  time: number | null
  scheduled: number | null
  track: string | null
  /** true if the platform differs from the timetable */
  trackChanged: boolean
  cancelled: boolean
}

/** Riding one vehicle from `from` to `to`. */
export interface JourneyTransitLeg {
  kind: 'transit'
  /** same id as Vehicle.id / TripDetails.id, so the leg can open the live view */
  tripId: string
  line: string
  mode: ModeGroup
  headsign: string | null
  operator: string | null
  realtime: boolean
  cancelled: boolean
  /** departure at the boarding stop */
  from: JourneyStop
  /** arrival at the alighting stop */
  to: JourneyStop
  /** stops in between (arrival times) */
  intermediate: JourneyStop[]
  /** when the vehicle leaves the first stop of its whole run; it is on its way from then on */
  runStart: number | null
  /** when the vehicle reaches the last stop of its whole run */
  runEnd: number | null
}

/** Walking between stops, or from/to an address. */
export interface JourneyWalkLeg {
  kind: 'walk'
  /** null = the place the user searched from / to (an address or their position) */
  from: string | null
  to: string | null
  dep: number
  arr: number
  /** metres, if known */
  distance: number | null
}

export type JourneyLeg = JourneyTransitLeg | JourneyWalkLeg

export interface Journey {
  dep: number
  scheduledDep: number
  arr: number
  scheduledArr: number
  transfers: number
  legs: JourneyLeg[]
}

/** Result of a connection search. */
export interface JourneyPlan {
  journeys: Journey[]
  /** opaque cursors for the next page of connections, null = none */
  earlier: string | null
  later: string | null
}
