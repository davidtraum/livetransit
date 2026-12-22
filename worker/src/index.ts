import { currentBucket, isValidStopTile, isValidTile, TILE_BUCKET_SECONDS, TILE_WINDOW_SECONDS, tileBounds } from '../../shared/tiles'
import type { StopEventKind, StopInfo, StopTile } from '../../shared/types'
import { CACHE_VERSION, cached, readFallback, storeFallback, type CacheSource } from './cache'
import { ACCOUNT } from '../../shared/account'
import { stopPlaceDhid } from '../../shared/dhid'
import { bahnBookingUrl, parseTicketQuery, type TicketPlace } from '../../shared/tickets'
import { cleanSavedState, SAVED } from '../../shared/saved'
import { APNS_TOKEN, cleanWatchSync, DEVICE_ID, NOTIFY } from '../../shared/notify'
import type { AccountView, AuthConfig, ChatFeed, RideHistory, SignInResult, UsualDelay } from '../../shared/types'
import { parseRideInfo, parseToken, pictureType } from './account'
import type { AccountResult } from './accountObject'
import { authorTag, parseAfter, parseChatPost, parseNameCheck, RateLimiter } from './chat'
import type { PostResult } from './chatRoom'
import { parseClaim, parseEnd, parseReport, parseStarted } from './checkins'
import { MAX_RESULTS, searchOrigin, toPlaceMatches, UPSTREAM_RESULTS } from './geocode'
import { googleAudiences, GoogleTokenError, verifyGoogleIdToken } from './google'
import { parseServiceAccount } from './fcm'
import { watchOf } from './journeyWatch'
import { boardRequests, planRequests, syncPlanTimes } from './dbTracks'
import { delayStats } from './delayStats'
import { buildFacilities, DbApiError, DbStations, type StadaStation } from './dbStations'
import { buildStopBoard, buildStopInfo, buildStopMarkers } from './stops'
import { buildJourneyPlan, delayQuestions, parseVias, type UsualDelays } from './plan'
import { delayLine, isDelayArea, MAX_DELAY_AREAS } from '../../shared/delays'
import { STAT_FILTERS, STAT_PERIODS, type StatPeriod } from '../../shared/stats'
import { ALL_MODE_GROUPS, parseModeGroups } from '../../shared/modes'
import { MAX_TRANSFER_TIME, MAX_TRANSFERS_LIMIT, type PlanOptions } from '../../shared/planOptions'
import { BOARD_DB_STATIONS, fillTracks, PLAN_DB_STATIONS, tripBody } from './tracks'
import { jevAsk, moderate } from './moderation'
import { OpenBoards, openBoardsAuth, OpenBoardsError } from './openBoards'
import { Upstream, upstreamCooldown, UpstreamError, type UpPlan, type UpPlanLeg } from './upstream'
import { loadTile } from './vehicles'

export { Account } from './accountObject'
export { ChatRoom } from './chatRoom'
export { CheckinHub } from './checkinHub'
export { DelayStats } from './delayStats'
export { JourneyWatch } from './journeyWatch'

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization',
  'access-control-max-age': '86400',
  'access-control-expose-headers': 'retry-after, x-cache',
}

function json(body: string, opts: { status?: number; maxAge?: number; source?: CacheSource } = {}): Response {
  const headers: Record<string, string> = {
    ...CORS,
    'content-type': 'application/json; charset=utf-8',
    'cache-control': opts.maxAge ? `public, max-age=${opts.maxAge}` : 'no-store',
  }
  if (opts.source) headers['x-cache'] = opts.source
  return new Response(body, { status: opts.status ?? 200, headers })
}

function error(status: number, message: string): Response {
  return json(JSON.stringify({ error: message }), { status })
}

const nowSeconds = () => Math.floor(Date.now() / 1000)

async function handleTile(z: number, x: number, y: number, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!isValidTile(z, x, y)) return error(400, 'invalid tile')
  const now = nowSeconds()
  const bucket = currentBucket(now)
  const fallbackKey = `v${CACHE_VERSION}:last-tile:${z}/${x}/${y}`
  try {
    const { body, source } = await cached(`v${CACHE_VERSION}:tile:${z}/${x}/${y}@${bucket}`, TILE_BUCKET_SECONDS * 2, ctx, async () =>
      JSON.stringify(await loadTile(new Upstream(env), z, x, y, bucket)),
    )
    if (source !== 'memory') {
      // usable as a fallback while its time window still reaches a bit into the future
      storeFallback(fallbackKey, body, bucket + TILE_WINDOW_SECONDS - STALE_MARGIN_SECONDS - now, ctx)
    }
    // browsers may reuse the tile until the bucket rolls over
    const remaining = Math.max(1, bucket + TILE_BUCKET_SECONDS - now)
    return json(body, { maxAge: remaining, source })
  } catch (e) {
    const stale = await readFallback(fallbackKey)
    if (stale) return json(stale, { maxAge: 5, source: 'stale' })
    throw e
  }
}

/** A fallback tile must still cover at least this much of the future to be worth serving. */
const STALE_MARGIN_SECONDS = 30

/** `fresh`: loaded anew instead of from the cache, and not kept by the browser (pulled to refresh). */
async function handleTrip(id: string | null, fresh: boolean, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!id || id.length > 300) return error(400, 'missing trip id')
  try {
    const { body, source } = await tripBody(id, env, ctx, fresh)
    return json(body, { maxAge: fresh ? undefined : 10, source })
  } catch (e) {
    if (e instanceof UpstreamError && (e.status === 404 || e.status === 400 || e.status === 422)) {
      return error(404, 'trip not found')
    }
    throw e
  }
}

/** Upstream answers for an unknown stop id. */
const isNotFound = (e: unknown) => e instanceof UpstreamError && (e.status === 404 || e.status === 400 || e.status === 422)
const DAY = 86_400

async function handleStopTile(z: number, x: number, y: number, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!isValidStopTile(z, x, y)) return error(400, 'invalid tile')
  const { body, source } = await cached(`v${CACHE_VERSION}:stops:${z}/${x}/${y}`, DAY, ctx, async () => {
    const tile: StopTile = { z, x, y, stops: buildStopMarkers(await new Upstream(env).stops(tileBounds(z, x, y))) }
    return JSON.stringify(tile)
  })
  return json(body, { maxAge: 6 * 3600, source })
}

function validStopId(id: string | null): id is string {
  return !!id && id.length <= 300
}

const stopInfoCached = (id: string, env: Env, ctx: ExecutionContext) =>
  cached(`v${CACHE_VERSION}:stop:${id}`, DAY, ctx, async () => JSON.stringify(buildStopInfo(await new Upstream(env).stopDetails(id))))

async function handleStopInfo(id: string | null, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!validStopId(id)) return error(400, 'missing stop id')
  try {
    const { body, source } = await stopInfoCached(id, env, ctx)
    return json(body, { maxAge: 3600, source })
  } catch (e) {
    if (isNotFound(e)) return error(404, 'stop not found')
    throw e
  }
}

/* ---- facilities of German stations from DB (see dbStations.ts) ---- */

/** Elevators break and get fixed: the answer is kept this long. */
const STATION_TTL_SECONDS = 300
/** The board that names the StaDa number of a stop place: from a little before now to this far ahead (OpenBoards allows 8 h). */
const NUMBER_BOARD_SECONDS = 6 * 3600

/** The StaDa number of a stop: from an OpenBoards board, else by searching StaDa near the stop; null if DB does not know it. */
async function stationNumber(id: string, dhid: string, db: DbStations, env: Env, ctx: ExecutionContext): Promise<number | null> {
  const auth = openBoardsAuth(env)!
  const { body } = await cached(`v${CACHE_VERSION}:db:stada-number:${dhid}`, DAY, ctx, async () => {
    const now = nowSeconds()
    try {
      const n = await new OpenBoards(auth).stationNumber(dhid, now - 1800, now + NUMBER_BOARD_SECONDS)
      if (n) return JSON.stringify(n)
    } catch (e) {
      console.warn(`db station number ${dhid}`, e instanceof Error ? e.message : e)
    }
    const info = JSON.parse((await stopInfoCached(id, env, ctx)).body) as StopInfo
    const found = await db.findStation(info.name, info.lon, info.lat)
    return JSON.stringify(found?.number ?? null)
  })
  return JSON.parse(body) as number | null
}

async function handleStation(id: string | null, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!validStopId(id)) return error(400, 'missing stop id')
  const auth = openBoardsAuth(env)
  const dhid = stopPlaceDhid(id)
  // not in Germany, or no access to the DB API
  if (!auth || !dhid) return json(JSON.stringify(buildFacilities(id, null, null, nowSeconds())), { maxAge: 3600 })
  try {
    const { body, source } = await cached(`v${CACHE_VERSION}:station:${id}`, STATION_TTL_SECONDS, ctx, async () => {
      const db = new DbStations(auth)
      const number = await stationNumber(id, dhid, db, env, ctx)
      if (!number) return JSON.stringify(buildFacilities(id, null, null, nowSeconds()))
      const station = await cached(`v${CACHE_VERSION}:db:stada:${number}`, DAY, ctx, async () => JSON.stringify(await db.station(number)))
      let equipment = null
      try {
        equipment = await db.equipment(number)
      } catch (e) {
        // the station's facilities are still worth showing
        console.warn(`db fasta ${number}`, e instanceof Error ? e.message : e)
      }
      return JSON.stringify(buildFacilities(id, JSON.parse(station.body) as StadaStation | null, equipment, nowSeconds()))
    })
    return json(body, { maxAge: 60, source })
  } catch (e) {
    if (isNotFound(e)) return error(404, 'stop not found')
    if (e instanceof DbApiError || e instanceof OpenBoardsError) return error(e.status === 429 ? 503 : 502, `db: ${e.message}`)
    throw e
  }
}

/* ---- tickets: on to the booking search of bahn.de (see shared/tickets.ts) ---- */

/** Longest the lookup of a stop may take before the link goes out with the name only. */
const TICKET_LOOKUP_MS = 6_000

/** The main stop place (EVA) of a StaDa station. */
function mainEva(station: StadaStation | null): number | null {
  const evas = station?.evaNumbers ?? []
  const n = (evas.find((e) => e.isMain) ?? evas[0])?.number
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null
}

/** A German stop as a station of DB: its EVA from StaDa (both lookups cached for a day); null if DB does not know it. */
async function ticketStation(id: string, env: Env, ctx: ExecutionContext): Promise<TicketPlace | null> {
  const auth = openBoardsAuth(env)
  const dhid = stopPlaceDhid(id)
  if (!auth || !dhid) return null
  const db = new DbStations(auth)
  const number = await stationNumber(id, dhid, db, env, ctx)
  if (!number) return null
  const { body } = await cached(`v${CACHE_VERSION}:db:stada:${number}`, DAY, ctx, async () => JSON.stringify(await db.station(number)))
  const station = JSON.parse(body) as StadaStation | null
  const eva = mainEva(station)
  return eva ? { name: station?.name?.trim() || '', eva } : null
}

/** Where a ticket search starts or ends: a station of DB, else the spot of the stop, else just its name. */
async function ticketPlace(id: string, name: string, env: Env, ctx: ExecutionContext): Promise<TicketPlace> {
  try {
    const station = await ticketStation(id, env, ctx)
    if (station) return { ...station, name: station.name || name }
  } catch (e) {
    console.warn(`ticket station ${id}`, e instanceof Error ? e.message : e)
  }
  try {
    const info = JSON.parse((await stopInfoCached(id, env, ctx)).body) as StopInfo
    return { name, lat: info.lat, lon: info.lon }
  } catch (e) {
    console.warn(`ticket stop ${id}`, e instanceof Error ? e.message : e)
    return { name }
  }
}

/** GET /api/tickets?from&to&fromName&toName&time: sends the browser on to the booking search of bahn.de. */
async function handleTickets(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const trip = parseTicketQuery(url.searchParams)
  if (!trip) return error(400, 'invalid ticket query')
  const lookup = Promise.all([ticketPlace(trip.fromId, trip.fromName, env, ctx), ticketPlace(trip.toId, trip.toName, env, ctx)])
  const names: [TicketPlace, TicketPlace] = [{ name: trip.fromName }, { name: trip.toName }]
  let timer: ReturnType<typeof setTimeout> | null = null
  const late = new Promise<[TicketPlace, TicketPlace]>((resolve) => {
    timer = setTimeout(() => resolve(names), TICKET_LOOKUP_MS)
  })
  const [from, to] = await Promise.race([lookup, late])
  if (timer !== null) clearTimeout(timer)
  return new Response(null, {
    status: 302,
    headers: { ...CORS, location: bahnBookingUrl(from, to, trip.dep), 'cache-control': 'no-store' },
  })
}

/** Events per page; a big station has this many in about ten minutes. */
const BOARD_PAGE_SIZE = 40
const BOARD_BUCKET_SECONDS = 30

async function handleStopTimes(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const id = url.searchParams.get('id')
  if (!validStopId(id)) return error(400, 'missing stop id')
  const kind = (url.searchParams.get('kind') ?? 'departures') as StopEventKind
  if (kind !== 'departures' && kind !== 'arrivals') return error(400, 'invalid kind')
  const cursor = url.searchParams.get('cursor') ?? ''
  if (cursor.length > 500) return error(400, 'invalid cursor')
  const now = nowSeconds()
  const bucket = now - (now % BOARD_BUCKET_SECONDS)
  try {
    const { body, source } = await cached(`v${CACHE_VERSION}:board:${kind}:${id}:${cursor}@${bucket}`, BOARD_BUCKET_SECONDS, ctx, async () => {
      const res = await new Upstream(env).stopTimes(id, kind === 'arrivals', BOARD_PAGE_SIZE, cursor || undefined)
      await fillTracks(env, ctx, () => boardRequests(res, kind), BOARD_DB_STATIONS)
      return JSON.stringify(buildStopBoard(id, kind, res, now))
    })
    return json(body, { maxAge: Math.max(1, bucket + BOARD_BUCKET_SECONDS - now), source })
  } catch (e) {
    if (isNotFound(e)) return error(404, 'stop not found')
    throw e
  }
}

async function handleGeocode(req: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const q = (url.searchParams.get('q') ?? '').trim()
  if (q.length < 2) return json('[]', { maxAge: 3600 })
  if (q.length > 100) return error(400, 'query too long')
  const origin = searchOrigin(url, req.cf as IncomingRequestCfProperties | undefined)
  const biasKey = origin ? `${origin.lat},${origin.lon}` : '-'
  const { body, source } = await cached(`v${CACHE_VERSION}:geo4:${q.toLowerCase()}@${biasKey}`, 86_400, ctx, async () => {
    const matches = await new Upstream(env).geocode(q, origin?.lat, origin?.lon, UPSTREAM_RESULTS)
    return JSON.stringify(toPlaceMatches(matches, origin ?? undefined, MAX_RESULTS, q))
  })
  return json(body, { maxAge: 3600, source })
}

/** A stop id from the geocoder or "lat,lon". */
const isPlace = (p: string) => p.length > 0 && p.length <= 200
const CURSOR = /^[A-Z]{1,12}\|\d{1,12}$/

/** A whole number from 0 to max; `fallback` when missing, undefined when invalid. */
function intParam(url: URL, name: string, max: number, fallback: number | null): number | null | undefined {
  const raw = url.searchParams.get(name)
  if (raw === null || raw === '') return fallback
  if (!/^\d{1,3}$/.test(raw)) return undefined
  const n = Number(raw)
  return n <= max ? n : undefined
}

/** bikes=1, maxTransfers=0…10, transferTime=0…60 (minutes); null when a value is invalid. */
function parsePlanOptions(url: URL): PlanOptions | null {
  const maxTransfers = intParam(url, 'maxTransfers', MAX_TRANSFERS_LIMIT, null)
  const transferTime = intParam(url, 'transferTime', MAX_TRANSFER_TIME, 0)
  if (maxTransfers === undefined || transferTime === undefined || transferTime === null) return null
  return {
    bikes: url.searchParams.get('bikes') === '1',
    maxTransfers,
    transferTime,
  }
}

/** The options in a cache key; empty for the defaults, so plain searches keep sharing their entries. */
function planOptionsKey(o: PlanOptions): string {
  let key = ''
  if (o.bikes) key += '|bikes'
  if (o.maxTransfers !== null) key += `|maxTransfers:${o.maxTransfers}`
  if (o.transferTime) key += `|transferTime:${o.transferTime}`
  return key
}

async function handlePlan(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const from = (url.searchParams.get('from') ?? '').trim()
  const to = (url.searchParams.get('to') ?? '').trim()
  if (!isPlace(from) || !isPlace(to)) return error(400, 'missing from/to')
  if (from === to) return error(400, 'from and to are the same')
  const via = parseVias(url.searchParams, from, to)
  if (!via) return error(400, 'invalid via')
  const cursor = url.searchParams.get('cursor') || undefined
  if (cursor && !CURSOR.test(cursor)) return error(400, 'invalid cursor')
  const timeParam = url.searchParams.get('time')
  const requested = timeParam ? Number(timeParam) : nowSeconds()
  if (!Number.isFinite(requested) || requested <= 0) return error(400, 'invalid time')
  // whole minutes: everyone searching "now" within the same minute shares one upstream call
  const time = requested - (requested % 60)
  const arriveBy = url.searchParams.get('arriveBy') === '1'
  const modes = parseModeGroups(url.searchParams.get('modes'))
  if (!modes || modes.length === 0) return error(400, 'invalid modes')
  const modesKey = modes.length === ALL_MODE_GROUPS.length ? '' : `|modes:${modes.join(',')}`
  const options = parsePlanOptions(url)
  if (!options) return error(400, 'invalid options')

  // a cursor carries its own time; via ids contain no commas
  const viaKey = via.length ? `|via:${via.map((v) => v.id).join(',')}@${via.map((v) => v.stay).join(',')}` : ''
  const key = `v${CACHE_VERSION}:plan:${from}|${to}|${arriveBy ? 'a' : 'd'}|${cursor ?? time}${viaKey}${modesKey}${planOptionsKey(options)}`
  try {
    const { body, source } = await cached(key, 60, ctx, async () => {
      const plan = await new Upstream(env).plan({ from, to, time, arriveBy, cursor, via, modes, ...options })
      const [usual] = await Promise.all([usualDelays(env, plan), fillTracks(env, ctx, () => planRequests(plan), PLAN_DB_STATIONS)])
      syncPlanTimes(plan)
      return JSON.stringify(buildJourneyPlan(plan, usual))
    })
    return json(body, { maxAge: 30, source })
  } catch (e) {
    // unknown place, time outside the timetable, …
    if (e instanceof UpstreamError && (e.status === 400 || e.status === 404 || e.status === 422)) {
      return error(422, e.message)
    }
    throw e
  }
}

/* ---- how late lines usually are (measured by DelayStats, see delays.ts) ---- */

/** A connection search does not wait longer than this for the statistics. */
const USUAL_DELAYS_TIMEOUT_MS = 1500

/** How late the rides of a plan usually are; the plan goes out without when the statistics do not answer. */
async function usualDelays(env: Env, plan: UpPlan): Promise<UsualDelays> {
  const asked = delayQuestions(plan)
  const out = new Map<UpPlanLeg, UsualDelay>()
  if (asked.length === 0) return out
  try {
    const timeout = new Promise<null>((resolve) => setTimeout(resolve, USUAL_DELAYS_TIMEOUT_MS, null))
    const answers = await Promise.race([delayStats(env).usual(asked.map((a) => a.question)), timeout])
    answers?.forEach((usual, i) => usual && out.set(asked[i].leg, usual))
  } catch (e) {
    console.error('usual delays', e)
  }
  return out
}

/** Measurements come in every few minutes, but averages over weeks hardly move. */
const DELAYS_TTL_SECONDS = 20 * 60

/** GET /api/delays?mode=…&line=…&area=…&area=…: how late a line is over the week, in the areas it runs through. */
async function handleDelays(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const mode = ALL_MODE_GROUPS.find((m) => m === url.searchParams.get('mode'))
  const line = url.searchParams.get('line') ?? ''
  const key = mode && line.length <= 100 ? delayLine(mode, line) : null
  if (!mode || !key) return error(400, 'invalid line')
  const areas = [...new Set(url.searchParams.getAll('area'))].sort()
  if (areas.length === 0 || areas.length > MAX_DELAY_AREAS || !areas.every(isDelayArea)) return error(400, 'invalid areas')
  const { body, source } = await cached(`v${CACHE_VERSION}:delays:${key}|${areas.join(',')}`, DELAYS_TTL_SECONDS, ctx, async () =>
    JSON.stringify(await delayStats(env).profile(mode, line, areas)),
  )
  return json(body, { maxAge: 300, source })
}

/* ---- statistics about the delays in all of Germany (stats.ts) ---- */

/** A sweep comes every 10 minutes; what is about weeks may be a little older. */
const STATS_TTL_SECONDS: Record<StatPeriod, number> = { now: 120, today: 180, week: 900, month: 1800 }

/** GET /api/stats?period=…, /api/stats/map and /api/stats/lines, both also with filter=… */
async function handleStats(kind: 'germany' | 'map' | 'lines', url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const period = STAT_PERIODS.find((p) => p === url.searchParams.get('period'))
  if (!period) return error(400, 'invalid period')
  const filter = kind === 'germany' ? null : STAT_FILTERS.find((f) => f === url.searchParams.get('filter'))
  if (filter === undefined) return error(400, 'invalid filter')
  const key = `v${CACHE_VERSION}:stats:${kind}:${period}${filter ? `:${filter}` : ''}`
  const { body, source } = await cached(key, STATS_TTL_SECONDS[period], ctx, () => delayStats(env).statistics(kind, period, filter))
  return json(body, { maxAge: 60, source })
}

/* ---- GPS check-in ---- */

const hub = (env: Env) => env.CHECKIN_HUB.get(env.CHECKIN_HUB.idFromName('global'))
const MAX_BODY_CHARS = 2048

async function readJson(req: Request, maxChars = MAX_BODY_CHARS): Promise<unknown> {
  const text = await req.text()
  if (text.length > maxChars) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * One check-in per account: a signed-in device only shares its position while
 * it holds the account's check-in (the one started last). The device it takes
 * over from loses its position at once. Null: no (valid) session, the device
 * counts on its own; false: another device of the account holds it.
 */
async function claimCheckin(
  session: ReturnType<typeof sessionOf>,
  claim: { device: string; trip: string; started: number },
  env: Env,
  ctx: ExecutionContext,
): Promise<boolean | null> {
  if (!session) return null
  const result = await session.account.claimCheckin(session.secret, claim.device, claim.trip, claim.started)
  if (!result) return null
  if (result.ok && result.displaced) {
    const { device, trip } = result.displaced
    ctx.waitUntil(hub(env).end(device, trip).catch((e: unknown) => console.error(e)))
  }
  return result.ok
}

/**
 * POST /api/checkin: latest position of a checked-in device. Signed in, the
 * time on board also counts for the account (the account never sees the position).
 * `elsewhere`: the account is checked in on another device now, this one's check-in is over.
 */
async function handleCheckin(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = await readJson(req)
  const report = parseReport(body)
  if (!report) return error(400, 'invalid report')
  const session = sessionOf(req, env)
  const held = await claimCheckin(session, { device: report.device, trip: report.trip, started: parseStarted(body) }, env, ctx)
  if (held === false) return json(JSON.stringify({ ok: true, accepted: false, elsewhere: true }))
  const accepted = await hub(env).report(report)
  const ride = parseRideInfo(body)
  if (held && accepted && ride) ctx.waitUntil(session!.account.ride(session!.secret, ride).catch((e: unknown) => console.error(e)))
  return json(JSON.stringify({ ok: true, accepted }))
}

/**
 * POST /api/checkin/claim: a signed-in device is checked in (also without GPS,
 * when it reports no positions). With the ride's details the time on board
 * counts for the account's history and statistics, not for its points.
 * `elsewhere`: another device of the account took over.
 */
async function handleCheckinClaim(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = await readJson(req)
  const claim = parseClaim(body)
  if (!claim) return error(400, 'invalid request')
  const session = sessionOf(req, env)
  const held = await claimCheckin(session, claim, env, ctx)
  const ride = parseRideInfo(body)
  if (held && ride && ride.trip === claim.trip) ctx.waitUntil(session!.account.ride(session!.secret, ride, false).catch((e: unknown) => console.error(e)))
  return json(JSON.stringify({ ok: true, elsewhere: held === false }))
}

/** POST /api/checkin/end: check-out, the position disappears at once (and the ride of a signed-in device is over). */
async function handleCheckinEnd(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = parseEnd(await readJson(req))
  if (!body) return error(400, 'invalid request')
  await hub(env).end(body.device, body.trip)
  const session = sessionOf(req, env)
  if (session) ctx.waitUntil(session.account.endRide(session.secret, body.trip, body.device).catch((e: unknown) => console.error(e)))
  return json(JSON.stringify({ ok: true }))
}

/** Feed refresh interval; everybody in a colo shares one snapshot per bucket. */
const GPS_BUCKET_SECONDS = 4

/** GET /api/gps: every vehicle with someone on board sharing their position. */
async function handleGps(env: Env, ctx: ExecutionContext): Promise<Response> {
  const now = nowSeconds()
  const bucket = now - (now % GPS_BUCKET_SECONDS)
  const { body, source } = await cached(`v${CACHE_VERSION}:gps@${bucket}`, GPS_BUCKET_SECONDS, ctx, async () =>
    JSON.stringify(await hub(env).snapshot()),
  )
  return json(body, { maxAge: 2, source })
}

/* ---- chat among the people checked in on a vehicle ---- */

const chatRoom = (env: Env, trip: string) => env.CHAT_ROOMS.get(env.CHAT_ROOMS.idFromName(trip))
/** a message may be 300 characters, but sent with up to four times as many (spaces, emoji) */
const MAX_CHAT_BODY_CHARS = 4096
/** name checks per device; the real limit for messages sits in each chat */
const nameChecks = new RateLimiter(1, 10, 60)

function retryLater(status: number, message: string, seconds: number): Response {
  const res = error(status, message)
  res.headers.set('retry-after', String(seconds))
  return res
}

/** Who on a vehicle shares their position is looked up this often; everybody in a colo shares the answer. */
const CHAT_GPS_BUCKET_SECONDS = 5

/** Author tags (as in the vehicle's chat) of everybody sharing their GPS position on `trip` right now. */
async function gpsAuthors(env: Env, ctx: ExecutionContext, trip: string): Promise<string[]> {
  const now = nowSeconds()
  const bucket = now - (now % CHAT_GPS_BUCKET_SECONDS)
  const { body } = await cached(`v${CACHE_VERSION}:chat-gps:${trip}@${bucket}`, CHAT_GPS_BUCKET_SECONDS, ctx, async () => {
    const devices = await hub(env).sharing(trip)
    return JSON.stringify(await Promise.all(devices.map((d) => authorTag(trip, d))))
  })
  return JSON.parse(body) as string[]
}

/** GET /api/chat?trip=…&after=…: the messages of a vehicle's chat after message `after`, and who shares GPS. */
async function handleChatFeed(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const trip = url.searchParams.get('trip')
  if (!trip || trip.length > 300) return error(400, 'missing trip id')
  const after = parseAfter(url.searchParams.get('after'))
  if (after === null) return error(400, 'invalid after')
  const [feed, gps] = await Promise.all([
    chatRoom(env, trip).feed(trip, after),
    // the chat works without it: nobody is marked then
    gpsAuthors(env, ctx, trip).catch((e: unknown) => (console.error(e), [])),
  ])
  return json(JSON.stringify({ ...feed, gps } satisfies ChatFeed))
}

/**
 * POST /api/chat: posts a message, unless Jev finds it or the name offensive.
 * Signed in, name, picture and level come from the account, not from the request.
 */
async function handleChatPost(req: Request, env: Env): Promise<Response> {
  const post = parseChatPost(await readJson(req, MAX_CHAT_BODY_CHARS))
  if (!post) return error(400, 'invalid message')
  const session = sessionOf(req, env)
  let sender: { name: string; picture?: string | null; level?: number }
  if (session) {
    const identity = await session.account.chatIdentity(session.secret)
    if (!identity) return error(401, 'unauthorized')
    if (!identity.name) return error(409, 'no name')
    sender = { name: identity.name, picture: identity.picture, level: identity.level }
  } else {
    if (!post.name) return error(400, 'invalid message')
    sender = { name: post.name }
  }
  const author = await authorTag(post.trip, post.device)
  const result: PostResult = await chatRoom(env, post.trip).post({ trip: post.trip, author, text: post.text, ...sender })
  if (result.ok) return json(JSON.stringify({ ok: true, message: result.message }))
  if (result.reason === 'rejected') return json(JSON.stringify({ error: 'rejected', fields: result.fields }), { status: 422 })
  return retryLater(429, 'too many messages', result.retryAfter)
}

/** POST /api/chat/name: checks a display name with Jev before the app keeps it. */
async function handleChatName(req: Request, env: Env): Promise<Response> {
  const body = parseNameCheck(await readJson(req))
  if (!body) return error(400, 'invalid name')
  const wait = nameChecks.take(body.device, Date.now() / 1000)
  if (wait > 0) return retryLater(429, 'too many attempts', wait)
  const rejected = await moderate(jevAsk(env.TYPESAFE_API_KEY), { name: body.name })
  if (rejected.length) return json(JSON.stringify({ error: 'rejected', fields: rejected }), { status: 422 })
  return json(JSON.stringify({ ok: true, name: body.name }))
}

/* ---- notifications in the native apps (see shared/notify.ts and journeyWatch.ts) ---- */

/** syncs per device; the app sends one when something changes or it goes to the background */
const watchSyncs = new RateLimiter(0, 30, 60)

/**
 * POST /api/watch: push token, settings, journey and check-in of a device. Its
 * JourneyWatch looks after them from then on. `push: false`: this server sends
 * no notifications (no Firebase service account), nothing is kept.
 */
async function handleWatch(req: Request, env: Env): Promise<Response> {
  const sync = cleanWatchSync(await readJson(req, NOTIFY.maxBodyChars))
  if (!sync) return error(400, 'invalid')
  const wait = watchSyncs.take(sync.device, Date.now() / 1000)
  if (wait > 0) return retryLater(429, 'too many updates', wait)
  if (!parseServiceAccount(env.FCM_SERVICE_ACCOUNT)) return json(JSON.stringify({ ok: true, push: false }))
  await watchOf(env, sync.device).sync(sync)
  return json(JSON.stringify({ ok: true, push: true }))
}

/**
 * POST /api/watch/live: the push token of the Live Activity of journey `key`
 * on an iPhone (`device`), sent by the app's native part as soon as iOS hands
 * it out: also for one started by push while the app is not running. 404 when
 * the device has no such journey (any more).
 */
async function handleWatchLive(req: Request, env: Env): Promise<Response> {
  const body = (await readJson(req)) as { device?: unknown; key?: unknown; token?: unknown } | null
  if (!body || typeof body.device !== 'string' || !DEVICE_ID.test(body.device)) return error(400, 'invalid')
  if (typeof body.key !== 'string' || !body.key || body.key.length > 4000) return error(400, 'invalid')
  if (typeof body.token !== 'string' || !APNS_TOKEN.test(body.token)) return error(400, 'invalid')
  const wait = watchSyncs.take(body.device, Date.now() / 1000)
  if (wait > 0) return retryLater(429, 'too many updates', wait)
  if (!parseServiceAccount(env.FCM_SERVICE_ACCOUNT)) return json(JSON.stringify({ ok: true, push: false }))
  const known = await watchOf(env, body.device).liveToken(body.key, body.token)
  return known ? json(JSON.stringify({ ok: true, push: true })) : error(404, 'no such journey')
}

/** POST /api/watch/stop: no more notifications for the device; everything it sent is deleted. */
async function handleWatchStop(req: Request, env: Env): Promise<Response> {
  const body = (await readJson(req)) as { device?: unknown } | null
  if (!body || typeof body.device !== 'string' || !DEVICE_ID.test(body.device)) return error(400, 'invalid')
  await watchOf(env, body.device).forget()
  return json(JSON.stringify({ ok: true }))
}

/* ---- accounts: sign-in with Google, profile, level and rides ---- */

const accountById = (env: Env, id: string) => {
  try {
    return env.ACCOUNTS.get(env.ACCOUNTS.idFromString(id))
  } catch {
    return null // not an id of ours
  }
}

/** The account and session secret of the request's bearer token; null without one. */
function sessionOf(req: Request, env: Env) {
  const token = parseToken(req.headers.get('authorization'))
  const account = token ? accountById(env, token.id) : null
  return token && account ? { account, secret: token.secret } : null
}

/** sign-in attempts per address: each one checks a signature */
const signIns = new RateLimiter(0, 20, 60)

/** GET /api/auth/config: the Google client ids the app signs in with (they are public). */
function handleAuthConfig(env: Env): Response {
  const config: AuthConfig = {
    googleClientId: env.GOOGLE_CLIENT_ID?.trim() || null,
    googleIosClientId: env.GOOGLE_IOS_CLIENT_ID?.trim() || null,
  }
  return json(JSON.stringify(config), { maxAge: 300 })
}

/** POST /api/auth/google: trades a Google ID token for a session of our own. */
async function handleGoogleSignIn(req: Request, env: Env): Promise<Response> {
  const audiences = googleAudiences(env)
  if (!audiences.length) return error(503, 'sign-in is not configured')
  const body = (await readJson(req, 8192)) as { credential?: unknown; name?: unknown } | null
  if (!body || typeof body.credential !== 'string') return error(400, 'missing credential')
  const wait = signIns.take(req.headers.get('cf-connecting-ip') ?? 'unknown', Date.now() / 1000)
  if (wait > 0) return retryLater(429, 'too many attempts', wait)
  let google
  try {
    google = await verifyGoogleIdToken(body.credential, audiences)
  } catch (e) {
    if (e instanceof GoogleTokenError) return error(401, 'invalid credential')
    throw e
  }
  const id = env.ACCOUNTS.idFromName(`google:${google.sub}`)
  const nameHint = typeof body.name === 'string' ? body.name : null
  const { secret, account } = await env.ACCOUNTS.get(id).signIn(google, nameHint)
  const result: SignInResult = { token: `${id.toString()}.${secret}`, account }
  return json(JSON.stringify(result))
}

function accountResponse(result: AccountResult): Response {
  if (result.ok) return json(JSON.stringify(result.account))
  switch (result.reason) {
    case 'unauthorized':
      return error(401, 'unauthorized')
    case 'invalid':
      return error(400, 'invalid')
    case 'rejected':
      return json(JSON.stringify({ error: 'rejected', fields: ['name'] }), { status: 422 })
    case 'rate-limited':
      return retryLater(429, 'too many changes', result.retryAfter)
  }
}

/** Reads an uploaded picture without taking more than the limit. */
async function readPicture(req: Request): Promise<Uint8Array | null> {
  const declared = Number(req.headers.get('content-length') ?? 0)
  if (declared > ACCOUNT.maxPictureBytes) return null
  const bytes = new Uint8Array(await req.arrayBuffer())
  return bytes.length > 0 && bytes.length <= ACCOUNT.maxPictureBytes ? bytes : null
}

/** /api/me and below: the own account. */
async function handleMe(req: Request, path: string, env: Env): Promise<Response> {
  const session = sessionOf(req, env)
  if (!session) return error(401, 'unauthorized')
  const { account, secret } = session
  const method = req.method

  if (path === '/api/me' && method === 'GET') {
    const view: AccountView | null = await account.me(secret)
    return view ? json(JSON.stringify(view)) : error(401, 'unauthorized')
  }
  if (path === '/api/me/rides' && method === 'GET') {
    const history: RideHistory | null = await account.rides(secret)
    return history ? json(JSON.stringify(history)) : error(401, 'unauthorized')
  }
  if (path.startsWith('/api/me/rides/') && method === 'DELETE') {
    const id = path.slice('/api/me/rides/'.length)
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) return error(400, 'invalid ride')
    const view = await account.deleteRide(secret, id)
    if (view === null) return error(401, 'unauthorized')
    return view ? json(JSON.stringify(view)) : error(404, 'no such ride')
  }
  if (path === '/api/me' && method === 'DELETE') {
    return (await account.deleteAccount(secret)) ? json(JSON.stringify({ ok: true })) : error(401, 'unauthorized')
  }
  if (path === '/api/me/name' && method === 'POST') {
    const body = (await readJson(req)) as { name?: unknown } | null
    if (!body || typeof body.name !== 'string') return error(400, 'invalid')
    return accountResponse(await account.rename(secret, body.name))
  }
  if (path === '/api/me/picture' && method === 'PUT') {
    const bytes = await readPicture(req)
    if (!bytes) return error(413, 'picture too large')
    const type = pictureType(bytes)
    if (!type) return error(400, 'not a picture')
    return accountResponse(await account.setPicture(secret, bytes, type))
  }
  if (path === '/api/me/picture' && method === 'POST') {
    const body = (await readJson(req)) as { source?: unknown } | null
    const source = body?.source
    if (source !== 'google' && source !== 'none') return error(400, 'invalid source')
    return accountResponse(await account.usePicture(secret, source))
  }
  if (path === '/api/me/saved' && method === 'POST') {
    const theirs = cleanSavedState(await readJson(req, SAVED.maxBodyChars))
    if (!theirs) return error(400, 'invalid')
    const merged = await account.syncSaved(secret, theirs)
    return merged ? json(JSON.stringify(merged)) : error(401, 'unauthorized')
  }
  if (path === '/api/auth/logout' && method === 'POST') {
    await account.signOut(secret)
    return json(JSON.stringify({ ok: true }))
  }
  return error(405, 'method not allowed')
}

/** GET /api/picture/{account id}?v=…: an uploaded profile picture, as shown in the chat. */
async function handlePicture(id: string, url: URL, env: Env): Promise<Response> {
  const account = accountById(env, id)
  const picture = account ? await account.picture() : null
  if (!picture) return error(404, 'no picture')
  // the version in the URL changes with every upload
  const current = url.searchParams.get('v') === String(picture.version)
  return new Response(picture.bytes, {
    headers: {
      ...CORS,
      'content-type': picture.type,
      'cache-control': current ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
      'x-content-type-options': 'nosniff',
    },
  })
}

const isAccountPath = (path: string) => path === '/api/me' || path.startsWith('/api/me/') || path === '/api/auth/logout'

export default {
  async fetch(req, env, ctx): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })

    const url = new URL(req.url)
    const path = url.pathname
    if (req.method !== 'GET' || isAccountPath(path)) {
      try {
        if (isAccountPath(path)) return await handleMe(req, path, env)
        if (req.method === 'POST') {
          if (path === '/api/checkin') return await handleCheckin(req, env, ctx)
          if (path === '/api/checkin/end') return await handleCheckinEnd(req, env, ctx)
          if (path === '/api/checkin/claim') return await handleCheckinClaim(req, env, ctx)
          if (path === '/api/chat') return await handleChatPost(req, env)
          if (path === '/api/chat/name') return await handleChatName(req, env)
          if (path === '/api/watch') return await handleWatch(req, env)
          if (path === '/api/watch/stop') return await handleWatchStop(req, env)
          if (path === '/api/watch/live') return await handleWatchLive(req, env)
          if (path === '/api/auth/google') return await handleGoogleSignIn(req, env)
        }
      } catch (e) {
        console.error(e)
        return error(500, 'internal error')
      }
      return error(405, 'method not allowed')
    }

    try {
      // `time` lets clients correct a wrong device clock
      if (path === '/api/health') return json(JSON.stringify({ ok: true, time: Date.now() / 1000 }))

      const tile = path.match(/^\/api\/vehicles\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/)
      if (tile) return await handleTile(Number(tile[1]), Number(tile[2]), Number(tile[3]), env, ctx)

      if (path === '/api/trip') return await handleTrip(url.searchParams.get('id'), url.searchParams.get('fresh') === '1', env, ctx)
      if (path === '/api/geocode') return await handleGeocode(req, url, env, ctx)

      const stopTile = path.match(/^\/api\/stops\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/)
      if (stopTile) return await handleStopTile(Number(stopTile[1]), Number(stopTile[2]), Number(stopTile[3]), env, ctx)
      if (path === '/api/stop') return await handleStopInfo(url.searchParams.get('id'), env, ctx)
      if (path === '/api/station') return await handleStation(url.searchParams.get('id'), env, ctx)
      if (path === '/api/tickets') return await handleTickets(url, env, ctx)
      if (path === '/api/stoptimes') return await handleStopTimes(url, env, ctx)
      if (path === '/api/plan') return await handlePlan(url, env, ctx)
      if (path === '/api/delays') return await handleDelays(url, env, ctx)
      if (path === '/api/stats') return await handleStats('germany', url, env, ctx)
      if (path === '/api/stats/map') return await handleStats('map', url, env, ctx)
      if (path === '/api/stats/lines') return await handleStats('lines', url, env, ctx)
      if (path === '/api/gps') return await handleGps(env, ctx)
      if (path === '/api/chat') return await handleChatFeed(url, env, ctx)
      if (path === '/api/auth/config') return handleAuthConfig(env)
      const picture = path.match(/^\/api\/picture\/([0-9a-f]{64})$/)
      if (picture) return await handlePicture(picture[1], url, env)

      if (path.startsWith('/api/')) return error(404, 'not found')
      // anything else is the web app
      return env.ASSETS.fetch(req)
    } catch (e) {
      if (e instanceof UpstreamError && e.status === 429) {
        // tell clients when to come back instead of letting them hammer us (and the upstream)
        const res = error(503, 'upstream busy')
        res.headers.set('retry-after', String(Math.max(5, upstreamCooldown())))
        return res
      }
      if (e instanceof UpstreamError) return error(502, `upstream: ${e.message}`)
      if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
        return error(504, 'upstream timeout')
      }
      console.error(e)
      return error(500, 'internal error')
    }
  },

  /** Cron trigger (wrangler.jsonc): time to measure the delays in Germany again. */
  async scheduled(_event, env): Promise<void> {
    await delayStats(env).sweep()
  },
} satisfies ExportedHandler<Env>
