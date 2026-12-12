import { currentBucket, isValidTile, TILE_BUCKET_SECONDS, TILE_WINDOW_SECONDS } from '../../shared/tiles'
import { cached, readFallback, storeFallback, type CacheSource } from './cache'
import { toPlaceMatches } from './geocode'
import { buildJourneyPlan } from './plan'
import { buildTripDetails } from './trip'
import { Upstream, upstreamCooldown, UpstreamError } from './upstream'
import { loadTile } from './vehicles'

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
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

async function handleGeocode(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const q = (url.searchParams.get('q') ?? '').trim()
  if (q.length < 2) return json('[]', { maxAge: 3600 })
  if (q.length > 100) return error(400, 'query too long')
  const lat = Number(url.searchParams.get('lat'))
  const lon = Number(url.searchParams.get('lon'))
  const hasBias = url.searchParams.has('lat') && Number.isFinite(lat) && Number.isFinite(lon)
  // round the bias so nearby users share cache entries
  const biasKey = hasBias ? `${lat.toFixed(1)},${lon.toFixed(1)}` : '-'
  const { body, source } = await cached(`v${CACHE_VERSION}:geo:${q.toLowerCase()}@${biasKey}`, 86_400, ctx, async () => {
    const matches = await new Upstream(env).geocode(
      q,
      hasBias ? Number(lat.toFixed(1)) : undefined,
      hasBias ? Number(lon.toFixed(1)) : undefined,
    )
    return JSON.stringify(toPlaceMatches(matches))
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

export default {
  async fetch(req, env, ctx): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    if (req.method !== 'GET') return error(405, 'method not allowed')

    const url = new URL(req.url)
    const path = url.pathname
    try {
      // `time` lets clients correct a wrong device clock
      if (path === '/api/health') return json(JSON.stringify({ ok: true, time: Date.now() / 1000 }))

      const tile = path.match(/^\/api\/vehicles\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/)
      if (tile) return await handleTile(Number(tile[1]), Number(tile[2]), Number(tile[3]), env, ctx)

      if (path === '/api/trip') return await handleTrip(url.searchParams.get('id'), env, ctx)
      if (path === '/api/geocode') return await handleGeocode(url, env, ctx)
      if (path === '/api/plan') return await handlePlan(url, env, ctx)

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
