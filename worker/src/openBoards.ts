/**
 * Minimal client for DB OpenBoards (DB API Marketplace, RIS family), the source
 * of the tracks of trains at German stations that Transitous does not know (in
 * the German timetable (DELFI) only DB Fernverkehr comes with tracks, regional
 * trains and S-Bahn do not) and of DB's own live times, which are often ahead of
 * the realtime feed Transitous reads.
 *
 * A board is asked for one stop place (by its DHID, the id the German timetable
 * uses too) and a time window; it lists the rail departures or arrivals with
 * train number, planned and expected time, cancellation and the planned and
 * current platform.
 * Schema: worker/open_api_schemas/OpenBoards-1.0.3.json
 */

const BASE = 'https://apis.deutschebahn.com/db-api-marketplace/apis/open-boards/v1'

export type BoardKind = 'departures' | 'arrivals'

/** A train on a board, as far as we need it. */
export interface BoardEntry {
  /** train numbers: of the train here, and of the whole run if that differs */
  numbers: number[]
  /** planned time (epoch seconds) */
  scheduled: number
  /** best known platform, e.g. "1 A-C" */
  platform: string | null
  /** planned platform */
  platformSchedule: string | null
  /** at the stop place asked for (not at another one of the same station) */
  here: boolean
  /** expected time (epoch seconds) from DB's forecast or what happened; null without live data */
  time: number | null
  /** the stop is cancelled */
  cancelled: boolean
}

/* ---- the parts of the answer we read ---- */

interface RisPlatform {
  name?: string
}

interface RisEntry {
  evaNumber?: string
  time?: string
  timeSchedule?: string
  /** what `time` is based on: SCHEDULE (the timetable), PREVIEW (forecast) or REAL (happened) */
  timeType?: string
  cancelled?: boolean
  platform?: RisPlatform
  platformSchedule?: RisPlatform
  transport?: { journeyNumber?: number }
  journeyInfo?: { headerJourneyNumber?: number }
}

export interface RisBoard {
  departures?: RisEntry[]
  arrivals?: RisEntry[]
  stopPlaces?: { evaNumber?: string; ifopt?: string; stada?: string }[]
}

const name = (p: RisPlatform | undefined) => p?.name?.trim() || null

/** The best known time of an entry when it comes from live data (not just the timetable). */
function liveTime(e: RisEntry): number | null {
  if (e.timeType !== 'PREVIEW' && e.timeType !== 'REAL') return null
  const ms = Date.parse(e.time ?? '')
  return Number.isFinite(ms) ? Math.round(ms / 1000) : null
}

/** The StaDa number of the stop place `dhid` among the stop places of a board answer. */
export function stadaOf(board: RisBoard, dhid: string): number | null {
  const n = Number(board.stopPlaces?.find((s) => s.ifopt === dhid && s.stada)?.stada)
  return Number.isInteger(n) && n > 0 ? n : null
}

/** The trains of a board answer; entries without number or planned time are dropped. */
export function parseBoard(board: RisBoard, kind: BoardKind, dhid: string): BoardEntry[] {
  const here = new Set((board.stopPlaces ?? []).filter((s) => s.ifopt === dhid && s.evaNumber).map((s) => s.evaNumber!))
  const out: BoardEntry[] = []
  for (const e of (kind === 'departures' ? board.departures : board.arrivals) ?? []) {
    const ms = Date.parse(e.timeSchedule ?? '')
    const numbers = [...new Set([e.transport?.journeyNumber, e.journeyInfo?.headerJourneyNumber])].filter(
      (n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0,
    )
    if (!Number.isFinite(ms) || numbers.length === 0) continue
    out.push({
      numbers,
      scheduled: Math.round(ms / 1000),
      platform: name(e.platform),
      platformSchedule: name(e.platformSchedule),
      here: !!e.evaNumber && here.has(e.evaNumber),
      time: liveTime(e),
      cancelled: e.cancelled === true,
    })
  }
  return out
}

/* ---- client ---- */

export class OpenBoardsError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

/*
 * The calls of the free plan are limited. Per isolate we stay below 40 a
 * minute, run a few at a time and stop for a while after a 429 (other isolates
 * count too).
 */
const MAX_CONCURRENT = 4
const MAX_CALLS_PER_MINUTE = 40
const DEFAULT_COOLDOWN_SECONDS = 60
const MAX_QUEUE_WAIT_MS = 3_000
const TIMEOUT_MS = 4_000
const SLOT_EXPIRY_MS = 10_000
/** Per transport type (the API's maximum); a 30-minute window of a big station stays below it. */
const MAX_ENTRIES_PER_TYPE = 50

let cooldownUntil = 0
const recentCalls: number[] = []
const slots = new Set<{ since: number }>()
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function freeSlots(now: number): number {
  for (const s of slots) if (now - s.since > SLOT_EXPIRY_MS) slots.delete(s)
  return MAX_CONCURRENT - slots.size
}

/** Takes one call from this minute's budget; false when it is used up. */
function takeBudget(now: number): boolean {
  while (recentCalls.length && now - recentCalls[0] > 60_000) recentCalls.shift()
  if (recentCalls.length >= MAX_CALLS_PER_MINUTE) return false
  recentCalls.push(now)
  return true
}

/** For tests. */
export function resetOpenBoardsState() {
  cooldownUntil = 0
  recentCalls.length = 0
  slots.clear()
}

export interface OpenBoardsAuth {
  clientId: string
  apiKey: string
}

/** The credentials from the worker's secrets; null (no tracks from DB) without them. */
export function openBoardsAuth(env: { DB_CLIENT_ID?: string; DB_API_KEY?: string }): OpenBoardsAuth | null {
  const clientId = env.DB_CLIENT_ID?.trim()
  const apiKey = env.DB_API_KEY?.trim()
  return clientId && apiKey ? { clientId, apiKey } : null
}

const isoTime = (epochSeconds: number) => new Date(epochSeconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')

export class OpenBoards {
  constructor(
    private auth: OpenBoardsAuth,
    private fetcher: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  /**
   * Rail departures or arrivals at a stop place (DHID, not of a platform) from
   * `start` to `end` (epoch seconds, at most 8 h apart). Includes the other stop
   * places of the same station (e.g. a tunnel station of its own), marked as not `here`.
   */
  async board(kind: BoardKind, dhid: string, start: number, end: number): Promise<BoardEntry[]> {
    const board = await this.request(kind, dhid, start, end, MAX_ENTRIES_PER_TYPE)
    return board ? parseBoard(board, kind, dhid) : []
  }

  /**
   * The StaDa number of the station a stop place (DHID) belongs to, from the
   * stop places a short board lists; null when the board does not name it
   * (no trains in the window, or a stop place DB does not know).
   */
  async stationNumber(dhid: string, start: number, end: number): Promise<number | null> {
    const board = await this.request('departures', dhid, start, end, 1)
    return board ? stadaOf(board, dhid) : null
  }

  private async request(kind: BoardKind, dhid: string, start: number, end: number, maxEntries: number): Promise<RisBoard | null> {
    if (Date.now() < cooldownUntil) throw new OpenBoardsError(429, 'cooling down')
    const deadline = Date.now() + MAX_QUEUE_WAIT_MS
    while (freeSlots(Date.now()) <= 0) {
      if (Date.now() > deadline) throw new OpenBoardsError(429, 'busy')
      await sleep(30 + Math.random() * 40)
    }
    if (!takeBudget(Date.now())) throw new OpenBoardsError(429, 'budget used up')
    const slot = { since: Date.now() }
    slots.add(slot)
    try {
      const res = await this.fetcher(`${BASE}/${kind}`, {
        method: 'POST',
        headers: {
          'DB-Client-ID': this.auth.clientId,
          'DB-Api-Key': this.auth.apiKey,
          'content-type': 'application/json',
          accept: 'application/vnd.de.db.ris+json, application/json',
        },
        body: JSON.stringify({
          stopPlaceOrStation: { dhids: [dhid], boardConfigurations: ['DIRECT'] },
          timeWindow: { timeStart: isoTime(start), timeEnd: isoTime(end) },
          maxEntriesPerTransportType: maxEntries,
          languages: ['deu'],
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 600) : DEFAULT_COOLDOWN_SECONDS
        cooldownUntil = Date.now() + seconds * 1000
        await res.body?.cancel()
        throw new OpenBoardsError(429, 'rate limited')
      }
      // a stop place the API does not know (e.g. one without trains)
      if (res.status === 404) {
        await res.body?.cancel()
        return null
      }
      if (!res.ok) {
        let msg = `open boards ${res.status}`
        try {
          const problem = (await res.json()) as { title?: string; detail?: string }
          if (problem?.detail || problem?.title) msg += `: ${problem.detail ?? problem.title}`
        } catch {
          /* no problem+json */
        }
        throw new OpenBoardsError(res.status, msg)
      }
      return (await res.json()) as RisBoard
    } finally {
      slots.delete(slot)
    }
  }
}
