/**
 * Tracks of trains at DB stations from the DB Timetables API, where Transitous
 * has none (regional trains and S-Bahn: in the German timetable only DB
 * Fernverkehr comes with tracks).
 *
 * A stop of Transitous becomes a DB station by its position (the DB station list
 * in dbStationData.ts), a train becomes a stop of the DB timetable by its train
 * number and planned time there. Without that match nothing is filled in, so a
 * wrong station only costs a lookup, never a wrong track. The track is written
 * into the upstream place (`track`, and the planned one as `scheduledTrack`), so
 * the builders treat it like a track from Transitous, track changes included.
 */

import { toModeGroup } from '../../shared/modes'
import type { ModeGroup, StopEventKind } from '../../shared/types'
import { DB_STATION_DATA } from './dbStationData'
import { berlinStamp, TimetablesError, type IrisStop, type Timetables } from './timetables'
import { toEpoch, type UpItinerary, type UpPlace, type UpPlan, type UpStopTimes } from './upstream'

/* ---- DB stations by position ---- */

interface StationIndex {
  /** latitude and longitude × 1e5, sorted by latitude */
  lat: Int32Array
  lon: Int32Array
  /** EVA numbers per station, the main one first */
  evas: string[][]
}

let index: StationIndex | null = null

function stationIndex(): StationIndex {
  if (index) return index
  const rows = DB_STATION_DATA.split(';')
  const lat = new Int32Array(rows.length)
  const lon = new Int32Array(rows.length)
  const evas: string[][] = []
  rows.forEach((row, i) => {
    const [ids, la, lo] = row.split(',')
    evas.push(ids.split('+'))
    lat[i] = Number(la)
    lon[i] = Number(lo)
  })
  index = { lat, lon, evas }
  return index
}

/** A stop this close to a DB station is that station (DB and the German timetable mostly share the point). */
export const STATION_RADIUS_M = 300
/** Stations within the radius we try, nearest first. */
const MAX_NEARBY_STATIONS = 2
/** EVA numbers we try for one stop (a big station can have several, e.g. "tief" for the tunnel). */
const MAX_CANDIDATES = 4

/**
 * EVA numbers to try for a stop at this position: those of the nearest DB
 * station first (main number, then the others), then of the next one.
 */
export function evaNumbersNear(lat: number, lon: number, radius = STATION_RADIUS_M): string[] {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return []
  const idx = stationIndex()
  const dLat = (radius / 111_320) * 1e5
  const lo = Math.floor(lat * 1e5 - dLat)
  const hi = Math.ceil(lat * 1e5 + dLat)
  // first station at or above the band
  let a = 0
  let b = idx.lat.length
  while (a < b) {
    const mid = (a + b) >> 1
    if (idx.lat[mid] < lo) a = mid + 1
    else b = mid
  }
  const cosLat = Math.cos((lat * Math.PI) / 180)
  const near: { evas: string[]; d: number }[] = []
  for (let i = a; i < idx.lat.length && idx.lat[i] <= hi; i++) {
    const dy = ((idx.lat[i] / 1e5 - lat) * Math.PI * 6_371_000) / 180
    const dx = ((idx.lon[i] / 1e5 - lon) * Math.PI * 6_371_000 * cosLat) / 180
    const d = Math.hypot(dx, dy)
    if (d <= radius) near.push({ evas: idx.evas[i], d })
  }
  near.sort((x, y) => x.d - y.d)
  return near
    .slice(0, MAX_NEARBY_STATIONS)
    .flatMap((s) => s.evas)
    .slice(0, MAX_CANDIDATES)
}

/* ---- what to look up ---- */

/** Trains the DB timetable has; U-Bahn and trams run at stops of their own. */
const DB_MODES: ReadonlySet<ModeGroup> = new Set(['longdistance', 'regional', 'suburban'])

/**
 * The train number of a ride: the trip short name of the German timetable
 * ("028514"), else the number in the display name ("RE5 (28514)"). Without
 * leading zeros, as the DB timetable has it.
 */
export function trainNumber(tripShortName?: string | null, displayName?: string | null): string | null {
  const short = tripShortName?.trim() ?? ''
  const found = /^\d{1,6}$/.test(short) ? short : (displayName?.match(/\((\d{1,6})\)/)?.[1] ?? short.match(/(?:^|\D)(\d{3,6})$/)?.[1])
  const n = found?.replace(/^0+/, '')
  return n ? n : null
}

export interface TrackRequest {
  place: UpPlace
  kind: 'arr' | 'dep'
  number: string
  /** planned time at the stop */
  time: number
  /** EVA numbers to try, in order */
  candidates: string[]
}

function trackRequest(place: UpPlace | undefined, kind: 'arr' | 'dep', mode: string, number: string | null): TrackRequest | null {
  if (!place || place.track || place.scheduledTrack || !number) return null
  const group = toModeGroup(mode)
  if (!group || !DB_MODES.has(group)) return null
  const iso = kind === 'dep' ? (place.scheduledDeparture ?? place.departure) : (place.scheduledArrival ?? place.arrival)
  const time = toEpoch(iso)
  if (time === null) return null
  const candidates = evaNumbersNear(place.lat, place.lon)
  return candidates.length ? { place, kind, number, time, candidates } : null
}

const present = <T>(v: T | null): v is T => v !== null

/** Where the rides of a connection search are boarded and left. */
export function planRequests(plan: UpPlan): TrackRequest[] {
  const legs = [...plan.itineraries, ...(plan.direct ?? [])].flatMap((it) => it.legs).filter((l) => l.tripId)
  return legs
    .flatMap((l) => {
      const n = trainNumber(l.tripShortName, l.displayName)
      return [trackRequest(l.from, 'dep', l.mode, n), trackRequest(l.to, 'arr', l.mode, n)]
    })
    .filter(present)
}

/** The trains of a departure or arrival board. */
export function boardRequests(res: UpStopTimes, kind: StopEventKind): TrackRequest[] {
  return res.stopTimes
    .map((st) => trackRequest(st.place, kind === 'departures' ? 'dep' : 'arr', st.mode, trainNumber(st.tripShortName, st.displayName)))
    .filter(present)
}

/** Stops of a vehicle's run we look up: the next ones, the rest would cost too many calls. */
export const TRIP_STOPS_AHEAD = 5

/** The next stops of a vehicle's run (where it is now included). */
export function tripRequests(it: UpItinerary, now: number, ahead = TRIP_STOPS_AHEAD): TrackRequest[] {
  const out: TrackRequest[] = []
  const seen = new Set<UpPlace>()
  for (const leg of it.legs) {
    const n = trainNumber(leg.tripShortName, leg.displayName)
    const places = [leg.from, ...(leg.intermediateStops ?? []), leg.to]
    places.forEach((p, i) => {
      if (out.length >= ahead || seen.has(p)) return
      seen.add(p)
      const last = i === places.length - 1
      const leaves = toEpoch(p.departure) ?? toEpoch(p.arrival)
      if (leaves === null || leaves < now - 60) return
      const r = trackRequest(p, !last && (p.scheduledDeparture || p.departure) ? 'dep' : 'arr', leg.mode, n)
      if (r) out.push(r)
    })
  }
  return out
}

/* ---- matching ---- */

/** Stops a little in the past (late trains) up to tomorrow. */
const PAST_SECONDS = 2 * 3600
const FUTURE_SECONDS = 24 * 3600
/** Changes are only fetched for trains this soon; further ahead the planned track will do. */
const CHANGES_AHEAD_SECONDS = 6 * 3600
const PLAN_TTL_SECONDS = 6 * 3600
const CHANGES_TTL_SECONDS = 90
/** Time a lookup may take before further EVA numbers (rarely needed) are skipped. */
const SECOND_TRY_BUDGET_MS = 2_500

/** planned stop: id, number, arrival time, arrival track, departure time, departure track */
type PlanRow = [string, string, string, string, string, string]
/** changed tracks by stop id: arrival, departure */
type ChangeRows = Record<string, [string, string]>

/** Produces a cached string: from the cache, else by calling `produce` and keeping the result `ttl` seconds. */
export type CacheFn = (key: string, ttlSeconds: number, produce: () => Promise<string>) => Promise<string>

interface StationData {
  plan: PlanRow[]
  changes: ChangeRows
}

/** Hour slices (YYMMDDHH) to look in: the stop's hour and, near its edge, the next one over. */
function slicesFor(time: number): string[] {
  const stamp = berlinStamp(time)
  const minute = Number(stamp.slice(8, 10))
  const slices = [stamp.slice(0, 8)]
  if (minute < 15) slices.push(berlinStamp(time - 3600).slice(0, 8))
  if (minute >= 45) slices.push(berlinStamp(time + 3600).slice(0, 8))
  return slices
}

const stripZeros = (n: string | undefined) => (n ?? '').replace(/^0+/, '')

function planRows(stops: IrisStop[]): PlanRow[] {
  return stops
    .filter((s) => s.number)
    .map((s) => [s.id, stripZeros(s.number), s.ar?.pt ?? '', s.ar?.pp ?? '', s.dp?.pt ?? '', s.dp?.pp ?? ''])
}

function changeRows(stops: IrisStop[]): ChangeRows {
  const out: ChangeRows = {}
  for (const s of stops) if (s.ar?.cp || s.dp?.cp) out[s.id] = [s.ar?.cp ?? '', s.dp?.cp ?? '']
  return out
}

/** The part of the client the lookups need. */
export type TimetablesApi = Pick<Timetables, 'plan' | 'changes'>

export class DbTracks {
  constructor(
    private api: TimetablesApi,
    private cache: CacheFn,
    private now: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  private async planSlice(eva: string, slice: string): Promise<PlanRow[]> {
    const body = await this.cache(`db:plan:${eva}:${slice}`, PLAN_TTL_SECONDS, async () =>
      JSON.stringify(planRows(await this.api.plan(eva, slice.slice(0, 6), slice.slice(6, 8)))),
    )
    return JSON.parse(body) as PlanRow[]
  }

  private async changes(eva: string): Promise<ChangeRows> {
    const body = await this.cache(`db:fchg:${eva}`, CHANGES_TTL_SECONDS, async () => JSON.stringify(changeRows(await this.api.changes(eva))))
    return JSON.parse(body) as ChangeRows
  }

  /** What is known at a station for these requests; parts that fail are left out. */
  private async station(eva: string, requests: TrackRequest[], now: number): Promise<StationData> {
    const slices = [...new Set(requests.flatMap((r) => slicesFor(r.time)))]
    const wantChanges = requests.some((r) => r.time <= now + CHANGES_AHEAD_SECONDS)
    const [plans, changes] = await Promise.all([
      Promise.allSettled(slices.map((s) => this.planSlice(eva, s))),
      wantChanges
        ? this.changes(eva).catch((e: unknown) => {
            warn(eva, e)
            return {} as ChangeRows
          })
        : Promise.resolve({} as ChangeRows),
    ])
    const plan = plans.flatMap((p) => {
      if (p.status === 'fulfilled') return p.value
      warn(eva, p.reason)
      return []
    })
    return { plan, changes }
  }

  /**
   * Fills in the tracks the DB timetable has for these stops. Looks at no more
   * than `maxStations` EVA numbers. Returns how many were filled in.
   */
  async fill(requests: TrackRequest[], maxStations: number): Promise<number> {
    const now = this.now()
    const started = Date.now()
    let pending = requests.filter((r) => r.time >= now - PAST_SECONDS && r.time <= now + FUTURE_SECONDS)
    const used = new Set<string>()
    let filled = 0
    for (let rank = 0; rank < MAX_CANDIDATES && pending.length > 0; rank++) {
      if (rank > 0 && Date.now() - started > SECOND_TRY_BUDGET_MS) break
      const byEva = new Map<string, TrackRequest[]>()
      for (const r of pending) {
        const eva = r.candidates[rank]
        if (!eva) continue
        if (!used.has(eva)) {
          if (used.size >= maxStations) continue
          used.add(eva)
        }
        byEva.set(eva, [...(byEva.get(eva) ?? []), r])
      }
      if (byEva.size === 0) break
      const found = new Set<TrackRequest>()
      await Promise.all(
        [...byEva].map(async ([eva, rs]) => {
          const data = await this.station(eva, rs, now)
          for (const r of rs) {
            const result = match(data, r)
            if (!result) continue
            found.add(r)
            if (!result.track) continue
            r.place.track = result.track
            if (result.planned) r.place.scheduledTrack = result.planned
            filled++
          }
        }),
      )
      pending = pending.filter((r) => !found.has(r) && r.candidates.length > rank + 1)
    }
    return filled
  }
}

/** Failures worth a look (wrong credentials, API down); a used-up budget is expected now and then. */
function warn(eva: string, e: unknown) {
  if (e instanceof TimetablesError && e.status === 429) return
  console.warn(`db timetables ${eva}: ${e instanceof Error ? e.message : String(e)}`)
}

/** The stop of this train at the planned time (±1 min); null if the station does not have it. */
function match(data: StationData, r: TrackRequest): { track: string | null; planned: string | null } | null {
  const times = new Set([berlinStamp(r.time - 60), berlinStamp(r.time), berlinStamp(r.time + 60)])
  const dep = r.kind === 'dep'
  const row = data.plan.find((p) => p[1] === r.number && times.has(dep ? p[4] : p[2]))
  if (!row) return null
  const planned = (dep ? row[5] : row[3]) || null
  const changed = data.changes[row[0]]?.[dep ? 1 : 0] || null
  return { track: changed ?? planned, planned }
}
