import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodePolyline } from '../shared/polyline'
import worker from '../worker/src/index'
import { resetUpstreamState } from '../worker/src/upstream'

const env = { UPSTREAM_BASE: 'https://upstream.test', USER_AGENT: 'test' } as Env
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext

function upstreamSegments(nowSeconds: number) {
  const iso = (s: number) => new Date(s * 1000).toISOString()
  return [
    {
      trips: [{ tripId: 'bus-1', displayName: '64' }],
      mode: 'BUS',
      from: { name: 'A', lat: 50.1, lon: 8.66 },
      to: { name: 'B', lat: 50.1, lon: 8.67 },
      departure: iso(nowSeconds),
      arrival: iso(nowSeconds + 120),
      scheduledDeparture: iso(nowSeconds),
      scheduledArrival: iso(nowSeconds + 120),
      realTime: true,
      polyline: encodePolyline([[8.66, 50.1], [8.67, 50.1]], 5),
    },
  ]
}

const get = (path: string) =>
  worker.fetch(new Request(`https://api.test${path}`) as Parameters<typeof worker.fetch>[0], env, ctx)

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  resetUpstreamState()
})

describe('vehicle tiles', () => {
  it('serve the last good tile while the upstream is down', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const t0 = Date.UTC(2026, 11, 11, 22, 0, 5)
    vi.setSystemTime(t0)

    vi.stubGlobal('fetch', vi.fn(async () => Response.json(upstreamSegments(t0 / 1000))))
    const fresh = await get('/api/vehicles/10/536/346')
    expect(fresh.status).toBe(200)
    expect(fresh.headers.get('x-cache')).toBe('upstream')

    // next time bucket, upstream times out
    vi.setSystemTime(t0 + 65_000)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('timed out', 'TimeoutError') }))
    const stale = await get('/api/vehicles/10/536/346')
    expect(stale.status).toBe(200)
    expect(stale.headers.get('x-cache')).toBe('stale')
    const body = (await stale.json()) as { vehicles: { line: string }[] }
    expect(body.vehicles.map((v) => v.line)).toEqual(['64'])

    // once the old window no longer reaches into the future, the error comes through
    vi.setSystemTime(t0 + 300_000)
    const gone = await get('/api/vehicles/10/536/346')
    expect(gone.status).toBe(504)
  })

  it('pause upstream calls after a 429 and tell clients when to come back', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(2026, 11, 12, 8, 0, 5))
    const upstream = vi.fn(
      async () => new Response('{"error":"slow down"}', { status: 429, headers: { 'retry-after': '42' } }),
    )
    vi.stubGlobal('fetch', upstream)

    const first = await get('/api/vehicles/10/540/350')
    expect(first.status).toBe(503)
    expect(Number(first.headers.get('retry-after'))).toBe(42)

    // other tiles and the same tile again: answered without asking the upstream
    expect((await get('/api/vehicles/10/541/350')).status).toBe(503)
    expect((await get('/api/vehicles/10/540/350')).status).toBe(503)
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it('limit parallel upstream calls and ask only once per tile', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(2026, 11, 12, 9, 0, 5))
    let running = 0
    let peak = 0
    const upstream = vi.fn(async () => {
      running++
      peak = Math.max(peak, running)
      await new Promise((resolve) => setTimeout(resolve, 30))
      running--
      return Response.json([])
    })
    vi.stubGlobal('fetch', upstream)

    const tiles = [600, 601, 602, 603, 604, 605].map((x) => `/api/vehicles/10/${x}/300`)
    // every tile requested twice at the same time, like two users opening the same area
    const responses = await Promise.all([...tiles, ...tiles].map(get))
    expect(responses.map((r) => r.status)).toEqual(Array(12).fill(200))
    expect(peak).toBeLessThanOrEqual(3)
    expect(upstream).toHaveBeenCalledTimes(6)
  })
})
