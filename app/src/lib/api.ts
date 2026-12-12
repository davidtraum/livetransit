import type {
  CheckinReport,
  GpsFeed,
  JourneyPlan,
  PlaceMatch,
  StopBoard,
  StopEventKind,
  StopInfo,
  StopTile,
  TripDetails,
  VehicleTile,
} from '@shared/types'

/** Empty in dev (Vite proxies /api), absolute worker URL for native builds. */
const BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** seconds the server asked us to wait (429/503), if any */
    public retryAfter: number | null = null,
  ) {
    super(message)
  }
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(BASE + path, { signal, headers: { Accept: 'application/json' } })
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg
    } catch {
      /* not JSON */
    }
    const retryAfter = Number(res.headers.get('retry-after'))
    throw new ApiError(res.status, msg, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null)
  }
  return (await res.json()) as T
}

export async function fetchServerTime(): Promise<number> {
  const res = await fetch(BASE + '/api/health', { cache: 'no-store' })
  return ((await res.json()) as { time: number }).time
}

export function fetchTile(z: number, x: number, y: number, signal?: AbortSignal): Promise<VehicleTile> {
  return getJson(`/api/vehicles/${z}/${x}/${y}`, signal)
}

export function fetchTrip(id: string, signal?: AbortSignal): Promise<TripDetails> {
  return getJson(`/api/trip?id=${encodeURIComponent(id)}`, signal)
}

/** `near` = the user's GPS position; without it the worker uses the location of the IP address. Results come nearest first. */
export function geocode(q: string, near?: { lat: number; lon: number }, signal?: AbortSignal): Promise<PlaceMatch[]> {
  const params = new URLSearchParams({ q })
  if (near) {
    params.set('lat', near.lat.toFixed(2))
    params.set('lon', near.lon.toFixed(2))
  }
  return getJson(`/api/geocode?${params}`, signal)
}

export interface PlanQuery {
  /** stop id or "lat,lon" */
  from: string
  to: string
  /** epoch seconds, omitted = now */
  time?: number
  arriveBy?: boolean
  cursor?: string
}

export function fetchPlan(q: PlanQuery, signal?: AbortSignal): Promise<JourneyPlan> {
  const params = new URLSearchParams({ from: q.from, to: q.to })
  if (q.time !== undefined) params.set('time', String(Math.floor(q.time)))
  if (q.arriveBy) params.set('arriveBy', '1')
  if (q.cursor) params.set('cursor', q.cursor)
  return getJson(`/api/plan?${params}`, signal)
}

export function fetchStopTile(z: number, x: number, y: number, signal?: AbortSignal): Promise<StopTile> {
  return getJson(`/api/stops/${z}/${x}/${y}`, signal)
}

export function fetchStopInfo(id: string, signal?: AbortSignal): Promise<StopInfo> {
  return getJson(`/api/stop?id=${encodeURIComponent(id)}`, signal)
}

export function fetchStopBoard(id: string, kind: StopEventKind, cursor?: string | null, signal?: AbortSignal): Promise<StopBoard> {
  const params = new URLSearchParams({ id, kind })
  if (cursor) params.set('cursor', cursor)
  return getJson(`/api/stoptimes?${params}`, signal)
}

/** Every vehicle with someone on board sharing their GPS position. */
export function fetchGps(signal?: AbortSignal): Promise<GpsFeed> {
  return getJson('/api/gps', signal)
}

async function postJson(path: string, body: unknown, keepalive = false): Promise<void> {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    // lets a check-out go through while the page is closing
    keepalive,
  })
  if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`)
}

export function sendCheckin(report: CheckinReport): Promise<void> {
  return postJson('/api/checkin', report)
}

export function sendCheckout(trip: string, device: string): Promise<void> {
  return postJson('/api/checkin/end', { trip, device }, true)
}
