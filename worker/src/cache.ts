/**
 * Two cache layers in front of the upstream API:
 *   1. per-isolate memory (fastest, also de-duplicates concurrent requests)
 *   2. Cloudflare's edge cache via the Cache API (shared by all isolates in a colo)
 * Failures are remembered briefly too, so client retries do not turn into
 * upstream retries.
 */

export type CacheSource = 'memory' | 'edge' | 'upstream' | 'stale'

/** Bump when the response format changes, so edge-cached entries of the old format are ignored. */
export const CACHE_VERSION = 3

/** What the cache needs of a request (or a Durable Object): finishing work after the answer is out. */
export type Waiter = Pick<ExecutionContext, 'waitUntil'>

interface Entry {
  body: string
  expires: number
}

const MAX_MEMORY_ENTRIES = 400
const memory = new Map<string, Entry>()
/**
 * Keys some request is producing right now (value: start time). Others wait by
 * polling the memory cache; Workers cancel requests that await a promise owned
 * by another request, so the promise itself is never shared.
 */
const inflight = new Map<string, number>()
const INFLIGHT_WAIT_MS = 10_000
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const failures = new Map<string, { error: unknown; expires: number }>()

const CACHE_HOST = 'https://livetransit-cache.internal/'

/**
 * The value for `key`: from the cache, else made by `produce` and kept `ttlSeconds`.
 * `refresh`: made anew even if cached (unless someone is making it right now), and
 * replaces what was cached, so the next requests get it too.
 */
export async function cached(
  key: string,
  ttlSeconds: number,
  ctx: Waiter,
  produce: () => Promise<string>,
  errorTtlSeconds = 10,
  { refresh = false }: { refresh?: boolean } = {},
): Promise<{ body: string; source: CacheSource }> {
  const lookup = () => {
    const t = Date.now()
    const hit = memory.get(key)
    if (hit && hit.expires > t) return { body: hit.body, source: 'memory' as const }
    const failed = failures.get(key)
    if (failed && failed.expires > t) throw failed.error
    return null
  }

  const found = refresh ? null : lookup()
  if (found) return found

  // someone else is already on it: wait for their result instead of asking the upstream twice
  const startedAt = inflight.get(key)
  if (startedAt !== undefined && Date.now() - startedAt < INFLIGHT_WAIT_MS) {
    const deadline = startedAt + INFLIGHT_WAIT_MS
    while (inflight.has(key) && Date.now() < deadline) await sleep(50)
    const after = lookup()
    if (after) return after
  }

  const now = Date.now()
  const work = (async () => {
    const cacheKey = new Request(CACHE_HOST + encodeURIComponent(key))
    const edgeCache = await openEdgeCache()

    const edge = refresh ? undefined : await edgeCache?.match(cacheKey)
    if (edge) {
      const body = await edge.text()
      const expires = Number(edge.headers.get('x-expires')) || now + ttlSeconds * 1000
      remember(key, body, expires)
      return { body, source: 'edge' as const }
    }

    let body: string
    try {
      body = await produce()
    } catch (error) {
      failures.set(key, { error, expires: Date.now() + errorTtlSeconds * 1000 })
      if (failures.size > MAX_MEMORY_ENTRIES) {
        for (const [k, v] of failures) if (v.expires <= Date.now()) failures.delete(k)
      }
      throw error
    }
    const expires = Date.now() + ttlSeconds * 1000
    remember(key, body, expires)
    if (edgeCache) {
      const res = new Response(body, {
        headers: {
          'content-type': 'application/json',
          'cache-control': `public, max-age=${ttlSeconds}`,
          'x-expires': String(expires),
        },
      })
      ctx.waitUntil(edgeCache.put(cacheKey, res).catch(() => undefined))
    }
    return { body, source: 'upstream' as const }
  })()

  inflight.set(key, now)
  try {
    return await work
  } finally {
    inflight.delete(key)
  }
}

/*
 * Last good value per key, kept apart from the regular cache. Served when the
 * upstream fails, so a short outage does not wipe every vehicle off the map.
 */
const MAX_FALLBACKS = 300
const fallbacks = new Map<string, Entry>()
const FALLBACK_PREFIX = 'fallback/'

export function storeFallback(key: string, body: string, ttlSeconds: number, ctx: Waiter) {
  if (ttlSeconds <= 0) return
  const expires = Date.now() + ttlSeconds * 1000
  fallbacks.delete(key) // re-insert to keep insertion order = recency
  fallbacks.set(key, { body, expires })
  while (fallbacks.size > MAX_FALLBACKS) fallbacks.delete(fallbacks.keys().next().value!)
  ctx.waitUntil(
    (async () => {
      const edgeCache = await openEdgeCache()
      if (!edgeCache) return
      const res = new Response(body, {
        headers: {
          'content-type': 'application/json',
          'cache-control': `public, max-age=${ttlSeconds}`,
          'x-expires': String(expires),
        },
      })
      await edgeCache.put(new Request(CACHE_HOST + FALLBACK_PREFIX + encodeURIComponent(key)), res)
    })().catch(() => undefined),
  )
}

export async function readFallback(key: string): Promise<string | null> {
  const now = Date.now()
  const hit = fallbacks.get(key)
  if (hit && hit.expires > now) return hit.body
  try {
    const edgeCache = await openEdgeCache()
    const res = await edgeCache?.match(new Request(CACHE_HOST + FALLBACK_PREFIX + encodeURIComponent(key)))
    if (!res || Number(res.headers.get('x-expires')) <= now) return null
    return await res.text()
  } catch {
    return null
  }
}

async function openEdgeCache(): Promise<Cache | null> {
  try {
    return (caches as unknown as { default: Cache }).default
  } catch {
    return null
  }
}

function remember(key: string, body: string, expires: number) {
  memory.set(key, { body, expires })
  if (memory.size <= MAX_MEMORY_ENTRIES) return
  const now = Date.now()
  for (const [k, v] of memory) if (v.expires <= now) memory.delete(k)
  // still too big: drop oldest insertions first
  for (const k of memory.keys()) {
    if (memory.size <= MAX_MEMORY_ENTRIES) break
    memory.delete(k)
  }
}
