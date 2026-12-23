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
  | 'monorail'
  | 'other'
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
  /** the vehicle uses another track than planned (missing in data from before this was known) */
  trackChanged?: boolean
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

/** A station on the map: all platforms and feeds of one place grouped together. */
export interface StopMarker {
  id: string
  name: string
  lat: number
  lon: number
  /** vehicle classes serving it, most important first */
  modes: ModeGroup[]
  /** how busy the station is (relative, higher = busier); decides which labels win */
  importance: number
}

/** Stations of one slippy-map tile. */
export interface StopTile {
  z: number
  x: number
  y: number
  stops: StopMarker[]
}

export interface StopLine {
  mode: ModeGroup
  name: string
}

/** Facts about a station that do not change during the day. */
export interface StopInfo {
  id: string
  name: string
  lat: number
  lon: number
  modes: ModeGroup[]
  /** local lines serving the station, by mode (most important first), then name */
  lines: StopLine[]
}

export type StopEventKind = 'departures' | 'arrivals'

/** What a station offers, from DB (StaDa); `stepFree` and `services` only list what DB says is there. */
export type StationService =
  | 'travelCenter'
  | 'dbInformation'
  | 'localServiceStaff'
  | 'mobilityService'
  | 'railwayMission'
  | 'dbLounge'
  | 'toilets'
  | 'lockers'
  | 'travelNecessities'
  | 'wifi'
  | 'parking'
  | 'bicycleParking'
  | 'taxiRank'
  | 'carRental'
  | 'localTransport'
  | 'lostAndFound'

/** Opening hours on one weekday (0 = Monday … 6 = Sunday), "HH:MM". */
export interface StationHours {
  day: number
  from: string
  to: string
}

export type EquipmentState = 'active' | 'inactive' | 'unknown'

/** An elevator or escalator and whether it runs (DB FaSta). */
export interface StationEquipment {
  id: string
  kind: 'elevator' | 'escalator'
  /** where it is, as DB words it (German), e.g. "zu Gleis 3/4" */
  description: string | null
  state: EquipmentState
}

/** GET /api/station: facilities, step-free access and elevators of a (German) station. */
export interface StationFacilities {
  stopId: string
  /** false: DB has nothing on this stop (not a DB station, or no access to the DB API) */
  available: boolean
  name: string | null
  /** e.g. "Europaplatz 1, 10557 Berlin" */
  address: string | null
  stepFree: 'yes' | 'partial' | 'no' | null
  services: StationService[]
  /** hours of the DB Information desk and of the staff on site; empty = none known */
  dbInformationHours: StationHours[]
  staffHours: StationHours[]
  /** 3-S-Zentrale (service and security) */
  servicePhone: string | null
  /** null: the status of elevators and escalators could not be loaded */
  equipment: StationEquipment[] | null
  generatedAt: number
}

/** One row of a departure or arrival board. */
export interface StopEvent {
  tripId: string
  line: string
  mode: ModeGroup
  /** destination for departures, origin for arrivals */
  direction: string
  /** realtime if available, else scheduled */
  time: number
  scheduled: number
  realtime: boolean
  track: string | null
  /** the vehicle uses another track than planned */
  trackChanged: boolean
  cancelled: boolean
}

/** The next departures or arrivals at a station. */
export interface StopBoard {
  stopId: string
  kind: StopEventKind
  events: StopEvent[]
  /** pass as `cursor` to get the events after these, null = no more */
  nextCursor: string | null
  generatedAt: number
}

export interface ApiError {
  error: string
}

/** A stop as seen by a journey: one time (departure or arrival, depending on where it is used). */
export interface JourneyStop {
  /** stop id (not in data from before this was known) */
  id?: string | null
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
  /** how late the line usually is at the alighting stop around that time (missing where nothing is known) */
  usual?: UsualDelay
}

/** How late a line usually is around a time (see shared/delays.ts). */
export interface UsualDelay {
  /** average delay in seconds, early counts as 0 */
  avg: number
  /** share of the measurements less than 6 minutes late, 0–1 */
  punctual: number
  /** how many measurements it is from */
  count: number
  /** which ones: this weekday and hour, this hour on working days, this hour on any day, or all */
  basis: 'weekday' | 'workdays' | 'hour' | 'all'
  /** where they are from (`delayArea`), to ask for the whole profile */
  area?: string
}

/** The most a line was ever late. */
export interface DelayRecord {
  /** seconds late */
  delay: number
  /** epoch seconds it was due at `stop` */
  at: number
  stop: string
}

/** GET /api/delays: how late a line is over the week in some areas. */
export interface DelayProfile {
  /** epoch seconds of the first measurement of all, null = nothing measured yet */
  since: number | null
  /** four numbers per hour of the week with measurements: see SLOT_FIELDS in shared/delays.ts */
  slots: number[]
  /** the most it was late there since records are kept, however long ago; null = never late so far */
  record: DelayRecord | null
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

/** A position report from someone checked in on a vehicle (POST /api/checkin). */
export interface CheckinReport {
  trip: string
  /** random id of the reporting install; one vehicle per device */
  device: string
  line: string
  mode: ModeGroup
  color: string | null
  lat: number
  lon: number
  /** meters */
  acc: number
  /** seconds since the fix was taken */
  age: number
}

/** One shared GPS fix as others see it: no device, only where and when. */
export interface GpsFix {
  lat: number
  lon: number
  acc: number
  /** epoch seconds (server clock) the fix was taken */
  time: number
}

/** A vehicle with at least one person sharing their GPS position on board. */
export interface GpsVehicle {
  trip: string
  line: string
  mode: ModeGroup
  color: string | null
  /** newest first */
  fixes: GpsFix[]
}

/** GET /api/gps */
export interface GpsFeed {
  generatedAt: number
  vehicles: GpsVehicle[]
}

/** A chat message among the people checked in on one vehicle. */
export interface ChatMessage {
  /** running number within the vehicle's chat, from 1 */
  seq: number
  /** the same for every message of one device in this chat, tells nothing else about it */
  author: string
  name: string
  text: string
  /** epoch seconds (server clock) */
  time: number
  /** profile picture of a signed-in sender: an https URL or a path below /api/ */
  picture?: string | null
  /** level of a signed-in sender; missing for anonymous ones */
  level?: number
}

/** GET /api/chat */
export interface ChatFeed {
  trip: string
  /** oldest first, only those after the requested `after` */
  messages: ChatMessage[]
  /** seq of the newest message in the chat, 0 when there is none */
  latest: number
  /** author tags of everybody sharing their GPS position on the vehicle right now (missing from older servers) */
  gps?: string[]
}

/** Why the server turned a name or message down. */
export type ChatField = 'name' | 'text'

/* ---- accounts (sign-in with Google) ---- */

/** Where the profile picture comes from. */
export type PictureSource = 'google' | 'upload' | 'none'

/** The own profile, as only the signed-in person sees it. */
export interface AccountProfile {
  /** display name in the chat; null until one is set */
  name: string | null
  /** an https URL or a path below /api/; null = no picture */
  picture: string | null
  pictureSource: PictureSource
  /** the Google account has a picture that can be used */
  hasGooglePicture: boolean
  /** of the Google account, only shown to the person themselves */
  email: string | null
}

/** One ride checked in on a vehicle while signed in. */
export interface RideRecord {
  id: string
  trip: string
  line: string
  mode: ModeGroup
  color: string | null
  headsign: string | null
  /** where the check-in started and the alighting stop picked for it */
  from: string | null
  to: string | null
  startedAt: number
  /** last report from on board */
  endedAt: number
  /** seconds on board, also while no position was shared (checked in without GPS) */
  seconds: number
  /** points this ride brought: only the time the position was shared counts */
  points: number
  /** seconds late leaving the boarding stop (realtime data, negative = early); null = unknown */
  depDelay: number | null
  /** seconds late at the alighting stop (realtime data, negative = early); null = unknown */
  arrDelay: number | null
  /** meters along the route while the position was shared; null = not measured (older rides) */
  meters: number | null
  /** still going on */
  active: boolean
}

/** GET /api/me */
export interface AccountView {
  profile: AccountProfile
  points: number
  /** the latest rides, newest first (all of them: GET /api/me/rides) */
  rides: RideRecord[]
  /** rides the account keeps, the one going on included */
  rideCount: number
  /** seconds on board of all rides ever, also those no longer kept */
  seconds: number
  createdAt: number
}

/** GET /api/me/rides: every ride the account keeps. */
export interface RideHistory {
  /** newest first */
  rides: RideRecord[]
}

/** POST /api/auth/google */
export interface SignInResult {
  token: string
  account: AccountView
}

/** GET /api/auth/config: what the app needs to offer sign-in; null = not set up. */
export interface AuthConfig {
  googleClientId: string | null
  googleIosClientId: string | null
}

/* ---- saved connections ("Verbindung merken"), synced between the devices of an account ---- */

/** A connection the user marked in the planner. */
export interface SavedJourney {
  /** see `savedKey`: stays the same while delays change */
  key: string
  journey: Journey
  /** names for walks from/to the searched address or position */
  fromLabel: string
  toLabel: string
  /** names of the via stops the search asked for */
  via: string[]
  /** server time when it was saved; a later removal undoes it */
  savedAt: number
  /** server time of the journey data (delays, tracks); the freshest data wins */
  updatedAt: number
}

/** A saved connection (or search) the user removed again, so other devices drop it too. */
export interface SavedRemoval {
  key: string
  /** server time of the removal; undoes saves from before */
  removedAt: number
  /** kept until then: a while after the connection would have expired anyway, or a while after removing a search */
  until: number
}

/** A place of a saved search, as the planner's form holds it. */
export interface SavedSearchPlace {
  id: string
  name: string
  type: PlaceMatch['type']
  lat: number
  lon: number
  area: string | null
  /** the user's own position, located again for every search (kept without coordinates) */
  mine?: boolean
}

/** A search the user saved in the planner, to run again with one tap. Saved searches do not expire. */
export interface SavedSearch {
  /** see `savedSearchKey`: start, via stops and destination */
  key: string
  from: SavedSearchPlace
  to: SavedSearchPlace
  /** via stops in the order they are visited, with the minimum stay in minutes */
  via: { place: SavedSearchPlace; stay: number }[]
  /** server time when it was saved; a later removal undoes it */
  savedAt: number
}

/** POST /api/me/saved, both ways: what one side knows. */
export interface SavedState {
  saved: SavedJourney[]
  removed: SavedRemoval[]
  /** saved searches, in the order they were saved (absent in data from before there were any) */
  searches: SavedSearch[]
  /** saved searches the user removed again, so other devices drop them too */
  removedSearches: SavedRemoval[]
}
