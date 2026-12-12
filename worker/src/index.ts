import { currentBucket, isValidStopTile, isValidTile, TILE_BUCKET_SECONDS, TILE_WINDOW_SECONDS, tileBounds } from '../../shared/tiles'
import type { StopEventKind, StopTile } from '../../shared/types'
import { cached, readFallback, storeFallback, type CacheSource } from './cache'
import { authorTag, parseAfter, parseChatPost, parseNameCheck, RateLimiter } from './chat'
import type { PostResult } from './chatRoom'
import { parseEnd, parseReport } from './checkins'
import { searchOrigin, toPlaceMatches } from './geocode'
import { buildStopBoard, buildStopInfo, buildStopMarkers } from './stops'
import { buildJourneyPlan } from './plan'
import { buildTripDetails } from './trip'
import { jevAsk, moderate, ModerationUnavailable } from './moderation'
import { Upstream, upstreamCooldown, UpstreamError } from './upstream'
import { loadTile } from './vehicles'

export { ChatRoom } from './chatRoom'
export { CheckinHub } from './checkinHub'

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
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

/** Bump when the response format changes, so edge-cached entries of the old format are ignored. */
const CACHE_VERSION = 2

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

async function handleTrip(id: string | null, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!id || id.length > 300) return error(400, 'missing trip id')
  const bucket = nowSeconds() - (nowSeconds() % 15)
  try {
    const { body, source } = await cached(`v${CACHE_VERSION}:trip:${id}@${bucket}`, 30, ctx, async () => {
      const details = buildTripDetails(id, await new Upstream(env).trip(id))
      if (!details) throw new UpstreamError(404, 'trip has no transit leg')
      return JSON.stringify(details)
    })
    return json(body, { maxAge: 10, source })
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

async function handleStopInfo(id: string | null, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!validStopId(id)) return error(400, 'missing stop id')
  try {
    const { body, source } = await cached(`v${CACHE_VERSION}:stop:${id}`, DAY, ctx, async () =>
      JSON.stringify(buildStopInfo(await new Upstream(env).stopDetails(id))),
    )
    return json(body, { maxAge: 3600, source })
  } catch (e) {
    if (isNotFound(e)) return error(404, 'stop not found')
    throw e
  }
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
  const { body, source } = await cached(`v${CACHE_VERSION}:geo2:${q.toLowerCase()}@${biasKey}`, 86_400, ctx, async () => {
    const matches = await new Upstream(env).geocode(q, origin?.lat, origin?.lon)
    return JSON.stringify(toPlaceMatches(matches, origin ?? undefined))
  })
  return json(body, { maxAge: 3600, source })
}

/** A stop id from the geocoder or "lat,lon". */
const isPlace = (p: string) => p.length > 0 && p.length <= 200
const CURSOR = /^[A-Z]{1,12}\|\d{1,12}$/

async function handlePlan(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const from = (url.searchParams.get('from') ?? '').trim()
  const to = (url.searchParams.get('to') ?? '').trim()
  if (!isPlace(from) || !isPlace(to)) return error(400, 'missing from/to')
  if (from === to) return error(400, 'from and to are the same')
  const cursor = url.searchParams.get('cursor') || undefined
  if (cursor && !CURSOR.test(cursor)) return error(400, 'invalid cursor')
  const timeParam = url.searchParams.get('time')
  const requested = timeParam ? Number(timeParam) : nowSeconds()
  if (!Number.isFinite(requested) || requested <= 0) return error(400, 'invalid time')
  // whole minutes: everyone searching "now" within the same minute shares one upstream call
  const time = requested - (requested % 60)
  const arriveBy = url.searchParams.get('arriveBy') === '1'

  // a cursor carries its own time
  const key = `v${CACHE_VERSION}:plan:${from}|${to}|${arriveBy ? 'a' : 'd'}|${cursor ?? time}`
  try {
    const { body, source } = await cached(key, 60, ctx, async () =>
      JSON.stringify(buildJourneyPlan(await new Upstream(env).plan({ from, to, time, arriveBy, cursor }))),
    )
    return json(body, { maxAge: 30, source })
  } catch (e) {
    // unknown place, time outside the timetable, …
    if (e instanceof UpstreamError && (e.status === 400 || e.status === 404 || e.status === 422)) {
      return error(422, e.message)
    }
    throw e
  }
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

/** POST /api/checkin: latest position of a checked-in device. */
async function handleCheckin(req: Request, env: Env): Promise<Response> {
  const report = parseReport(await readJson(req))
  if (!report) return error(400, 'invalid report')
  const accepted = await hub(env).report(report)
  return json(JSON.stringify({ ok: true, accepted }))
}

/** POST /api/checkin/end: check-out, the position disappears at once. */
async function handleCheckinEnd(req: Request, env: Env): Promise<Response> {
  const body = parseEnd(await readJson(req))
  if (!body) return error(400, 'invalid request')
  await hub(env).end(body.device, body.trip)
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

/** GET /api/chat?trip=…&after=…: the messages of a vehicle's chat after message `after`. */
async function handleChatFeed(url: URL, env: Env): Promise<Response> {
  const trip = url.searchParams.get('trip')
  if (!trip || trip.length > 300) return error(400, 'missing trip id')
  const after = parseAfter(url.searchParams.get('after'))
  if (after === null) return error(400, 'invalid after')
  return json(JSON.stringify(await chatRoom(env, trip).feed(trip, after)))
}

/** POST /api/chat: posts a message, if Jev finds neither it nor the name offensive. */
async function handleChatPost(req: Request, env: Env): Promise<Response> {
  const post = parseChatPost(await readJson(req, MAX_CHAT_BODY_CHARS))
  if (!post) return error(400, 'invalid message')
  const author = await authorTag(post.trip, post.device)
  const result: PostResult = await chatRoom(env, post.trip).post({ trip: post.trip, author, name: post.name, text: post.text })
  if (result.ok) return json(JSON.stringify({ ok: true, message: result.message }))
  if (result.reason === 'rejected') return json(JSON.stringify({ error: 'rejected', fields: result.fields }), { status: 422 })
  if (result.reason === 'rate-limited') return retryLater(429, 'too many messages', result.retryAfter)
  return retryLater(503, 'moderation unavailable', 10)
}

/** POST /api/chat/name: checks a display name with Jev before the app keeps it. */
async function handleChatName(req: Request, env: Env): Promise<Response> {
  const body = parseNameCheck(await readJson(req))
  if (!body) return error(400, 'invalid name')
  const wait = nameChecks.take(body.device, Date.now() / 1000)
  if (wait > 0) return retryLater(429, 'too many attempts', wait)
  try {
    const rejected = await moderate(jevAsk(env.TYPESAFE_API_KEY), { name: body.name })
    if (rejected.length) return json(JSON.stringify({ error: 'rejected', fields: rejected }), { status: 422 })
    return json(JSON.stringify({ ok: true, name: body.name }))
  } catch (e) {
    if (!(e instanceof ModerationUnavailable)) throw e
    console.error('chat moderation unavailable:', e.message, e.cause ?? '')
    return retryLater(503, 'moderation unavailable', 10)
  }
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })

    const url = new URL(req.url)
    const path = url.pathname
    if (req.method === 'POST') {
      try {
        if (path === '/api/checkin') return await handleCheckin(req, env)
        if (path === '/api/checkin/end') return await handleCheckinEnd(req, env)
        if (path === '/api/chat') return await handleChatPost(req, env)
        if (path === '/api/chat/name') return await handleChatName(req, env)
      } catch (e) {
        console.error(e)
        return error(500, 'internal error')
      }
    }
    if (req.method !== 'GET') return error(405, 'method not allowed')

    try {
      // `time` lets clients correct a wrong device clock
      if (path === '/api/health') return json(JSON.stringify({ ok: true, time: Date.now() / 1000 }))

      const tile = path.match(/^\/api\/vehicles\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/)
      if (tile) return await handleTile(Number(tile[1]), Number(tile[2]), Number(tile[3]), env, ctx)

      if (path === '/api/trip') return await handleTrip(url.searchParams.get('id'), env, ctx)
      if (path === '/api/geocode') return await handleGeocode(req, url, env, ctx)

      const stopTile = path.match(/^\/api\/stops\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/)
      if (stopTile) return await handleStopTile(Number(stopTile[1]), Number(stopTile[2]), Number(stopTile[3]), env, ctx)
      if (path === '/api/stop') return await handleStopInfo(url.searchParams.get('id'), env, ctx)
      if (path === '/api/stoptimes') return await handleStopTimes(url, env, ctx)
      if (path === '/api/plan') return await handlePlan(url, env, ctx)
      if (path === '/api/gps') return await handleGps(env, ctx)
      if (path === '/api/chat') return await handleChatFeed(url, env)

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
} satisfies ExportedHandler<Env>
