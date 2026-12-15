/**
 * Tracks of trains at German stations from DB OpenBoards, where Transitous has
 * none (regional trains and S-Bahn: in the German timetable only DB Fernverkehr
 * comes with tracks).
 *
 * A stop of Transitous is a stop place of DB by its DHID (the German timetable
 * uses the same ids), a train is an entry of the DB board by its train number
 * and planned time there. Without that match nothing is filled in, so a wrong
 * guess only costs a lookup, never a wrong track. The track is written into the
 * upstream place (`track`, and the planned one as `scheduledTrack`), so the
 * builders treat it like a track from Transitous, track changes included.
 */

import { toModeGroup } from '../../shared/modes'
import type { ModeGroup, StopEventKind } from '../../shared/types'
import { OpenBoardsError, type BoardEntry, type BoardKind, type OpenBoards } from './openBoards'
import { toEpoch, type UpItinerary, type UpPlace, type UpPlan, type UpStopTimes } from './upstream'

/* ---- what to look up ---- */

/** Trains on DB boards; U-Bahn and trams run at stops of their own. */
const DB_MODES: ReadonlySet<ModeGroup> = new Set(['longdistance', 'regional', 'suburban'])

/**
 * The DHID of the stop place of a Transitous stop id: "de-DELFI_de:05315:11201"
 * (a station) and "de-DELFI_de:07111:010001:72:02" (one of its platforms) are
 * both "de:…:…" after the feed name; platforms are not asked for, their station is.
 */
export function stopPlaceDhid(stopId: string | null | undefined): string | null {
  if (!stopId) return null
  const raw = stopId.slice(stopId.indexOf('_') + 1)
  return raw.match(/^(de:\d{5}:\d+)(?::|$)/)?.[1] ?? null
}

/**
 * The train number of a ride: the trip short name of the German timetable
 * ("028514"), else the number in the display name ("RE5 (28514)").
 */
export function trainNumber(tripShortName?: string | null, displayName?: string | null): number | null {
  const short = tripShortName?.trim() ?? ''
  const found = /^\d{1,6}$/.test(short) ? short : (displayName?.match(/\((\d{1,6})\)/)?.[1] ?? short.match(/(?:^|\D)(\d{3,6})$/)?.[1])
  const n = Number(found)
  return found && Number.isInteger(n) && n > 0 ? n : null
}

export interface TrackRequest {
  place: UpPlace
  kind: 'arr' | 'dep'
  number: number
  /** planned time at the stop */
  time: number
  /** best known time at the stop (decides the time window too) */
  expected: number
  dhid: string
}

function trackRequest(place: UpPlace | undefined, kind: 'arr' | 'dep', mode: string, number: number | null): TrackRequest | null {
  if (!place || place.track || place.scheduledTrack || !number) return null
  const group = toModeGroup(mode)
  if (!group || !DB_MODES.has(group)) return null
  const dhid = stopPlaceDhid(place.stopId)
  if (!dhid) return null
  const dep = kind === 'dep'
  const time = toEpoch(dep ? (place.scheduledDeparture ?? place.departure) : (place.scheduledArrival ?? place.arrival))
  if (time === null) return null
  const expected = toEpoch(dep ? place.departure : place.arrival) ?? time
  return { place, kind, number, time, expected, dhid }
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

/* ---- boards and matching ---- */

/** Stops a little in the past (late trains) up to tomorrow. */
const PAST_SECONDS = 2 * 3600
const FUTURE_SECONDS = 24 * 3600
/** One board covers this much time (and stays below the API's entries per transport type). */
export const WINDOW_SECONDS = 30 * 60
/** A stop this close to the edge of a window is also looked for in the next one over. */
const EDGE_SECONDS = 5 * 60
/** Boards change with the live data: kept briefly while near, longer when far ahead or past. */
const NEAR_TTL_SECONDS = 90
const FAR_TTL_SECONDS = 15 * 60
const PAST_TTL_SECONDS = 5 * 60
const NEAR_SECONDS = 3 * 3600

/** board entry: train numbers, planned time, platform, planned platform, at the stop place asked for */
type Row = [number[], number, string, string, 0 | 1]

/** Produces a cached string: from the cache, else by calling `produce` and keeping the result `ttl` seconds. */
export type CacheFn = (key: string, ttlSeconds: number, produce: () => Promise<string>) => Promise<string>

/** The part of the client the lookups need. */
export type BoardsApi = Pick<OpenBoards, 'board'>

/** Starts of the windows to look in for a stop: those of its planned and its expected time, and near an edge the next one over. */
function windowsFor(r: TrackRequest): number[] {
  const out = new Set<number>()
  for (const t of [r.time, r.expected]) {
    const start = t - (((t % WINDOW_SECONDS) + WINDOW_SECONDS) % WINDOW_SECONDS)
    out.add(start)
    if (t - start < EDGE_SECONDS) out.add(start - WINDOW_SECONDS)
    if (start + WINDOW_SECONDS - t <= EDGE_SECONDS) out.add(start + WINDOW_SECONDS)
  }
  return [...out]
}

function ttlFor(start: number, now: number): number {
  if (start + WINDOW_SECONDS < now) return PAST_TTL_SECONDS
  return start > now + NEAR_SECONDS ? FAR_TTL_SECONDS : NEAR_TTL_SECONDS
}

const toRow = (e: BoardEntry): Row => [e.numbers, e.scheduled, e.platform ?? '', e.platformSchedule ?? '', e.here ? 1 : 0]

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Failures worth a look (wrong credentials, API down); a used-up budget is expected now and then. */
function warn(dhid: string, e: unknown) {
  if (e instanceof OpenBoardsError && e.status === 429) return
  console.warn(`db open boards ${dhid}: ${message(e)}`)
}

/** What a lookup did, for the logs and the `x-db-tracks` header. */
export interface FillReport {
  /** stops that lack a track and could be looked up */
  requests: number
  /** stop places asked for */
  stations: number
  /** trains on the boards that came back */
  entries: number
  /** stops whose train was on a board */
  matched: number
  /** stops that got a track */
  filled: number
  /** the first few failures */
  errors: string[]
}

export function formatReport(r: FillReport): string {
  const parts = [`requests=${r.requests}`, `stations=${r.stations}`, `entries=${r.entries}`, `matched=${r.matched}`, `filled=${r.filled}`]
  if (r.errors.length) parts.push(`error=${r.errors.join(' | ')}`)
  // a header value: one line of printable ASCII
  return parts.join('; ').replace(/[^\x20-\x7e]/g, '?').slice(0, 300)
}

/** The entry of this train at the planned time (±1 min), at the stop place asked for first. */
function match(rows: Row[], r: TrackRequest): Row | null {
  const fits = rows.filter((row) => row[0].includes(r.number) && Math.abs(row[1] - r.time) <= 60)
  return fits.find((row) => row[4] === 1) ?? fits[0] ?? null
}

export class DbTracks {
  constructor(
    private api: BoardsApi,
    private cache: CacheFn,
    private now: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  private async window(kind: BoardKind, dhid: string, start: number, now: number): Promise<Row[]> {
    const body = await this.cache(`db:board:${kind}:${dhid}:${start}`, ttlFor(start, now), async () =>
      JSON.stringify((await this.api.board(kind, dhid, start, start + WINDOW_SECONDS)).map(toRow)),
    )
    return JSON.parse(body) as Row[]
  }

  /** The entries of the boards these requests need; windows that fail are left out (and noted in `errors`). */
  private async rows(kind: BoardKind, dhid: string, requests: TrackRequest[], now: number, errors: string[]): Promise<Row[]> {
    const starts = [...new Set(requests.flatMap(windowsFor))]
    const results = await Promise.allSettled(starts.map((s) => this.window(kind, dhid, s, now)))
    return results.flatMap((res) => {
      if (res.status === 'fulfilled') return res.value
      warn(dhid, res.reason)
      const m = message(res.reason)
      if (errors.length < 3 && !errors.includes(m)) errors.push(m)
      return []
    })
  }

  /**
   * Fills in the tracks DB has for these stops. Asks for no more than
   * `maxStations` stop places.
   */
  async fill(requests: TrackRequest[], maxStations: number): Promise<FillReport> {
    const now = this.now()
    const groups = new Map<string, { kind: BoardKind; dhid: string; requests: TrackRequest[] }>()
    const stations = new Set<string>()
    for (const r of requests) {
      if (r.time < now - PAST_SECONDS || r.time > now + FUTURE_SECONDS) continue
      if (!stations.has(r.dhid)) {
        if (stations.size >= maxStations) continue
        stations.add(r.dhid)
      }
      const kind: BoardKind = r.kind === 'dep' ? 'departures' : 'arrivals'
      const key = `${kind}|${r.dhid}`
      const group = groups.get(key) ?? { kind, dhid: r.dhid, requests: [] }
      group.requests.push(r)
      groups.set(key, group)
    }
    const report: FillReport = { requests: requests.length, stations: stations.size, entries: 0, matched: 0, filled: 0, errors: [] }
    await Promise.all(
      [...groups.values()].map(async (g) => {
        const rows = await this.rows(g.kind, g.dhid, g.requests, now, report.errors)
        report.entries += rows.length
        for (const r of g.requests) {
          const row = match(rows, r)
          if (!row) continue
          report.matched++
          const track = row[2] || row[3]
          if (!track) continue
          r.place.track = track
          if (row[3]) r.place.scheduledTrack = row[3]
          report.filled++
        }
      }),
    )
    return report
  }
}
