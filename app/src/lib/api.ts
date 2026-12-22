import { Capacitor } from '@capacitor/core'
import type { PlanOptions } from '@shared/planOptions'
import type {
  AccountView,
  AuthConfig,
  ChatFeed,
  ChatField,
  ChatMessage,
  CheckinReport,
  DelayProfile,
  GpsFeed,
  JourneyPlan,
  ModeGroup,
  PlaceMatch,
  RideHistory,
  SavedState,
  SignInResult,
  StationFacilities,
  StopBoard,
  StopEventKind,
  StopInfo,
  StopTile,
  TripDetails,
  VehicleTile,
} from '@shared/types'
import type { WatchSync } from '@shared/notify'
import type { GermanyStats, HeatStats, LineStats, StatFilter, StatPeriod } from '@shared/stats'

/** The deployed worker (bahnpilot.com). The apps load from capacitor://localhost (iOS) or https://localhost (Android) and talk to it. */
const NATIVE_API_BASE = 'https://bahnpilot.com'

/**
 * Where /api lives: VITE_API_BASE if set (e.g. a worker on the LAN while developing the apps),
 * else the worker for the apps and the page's own origin on the web (in dev Vite proxies /api).
 */
const BASE = (import.meta.env.VITE_API_BASE || (Capacitor.isNativePlatform() ? NATIVE_API_BASE : '')).replace(/\/$/, '')

/** A path below /api/ as a URL the app can load (absolute URLs stay as they are). */
export function apiUrl(pathOrUrl: string): string {
  return pathOrUrl.startsWith('/') ? BASE + pathOrUrl : pathOrUrl
}

/** Session token of the signed-in account; sent with every request that can use it. */
let authToken: string | null = null

export function setAuthToken(token: string | null) {
  authToken = token
}

function withAuth(headers: Record<string, string>): Record<string, string> {
  return authToken ? { ...headers, authorization: `Bearer ${authToken}` } : headers
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** seconds the server asked us to wait (429/503), if any */
    public retryAfter: number | null = null,
    /** what the chat turned down as offensive (422) */
    public fields: ChatField[] = [],
  ) {
    super(message)
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  let msg = `HTTP ${res.status}`
  let fields: ChatField[] = []
  try {
    const body = (await res.json()) as { error?: string; fields?: ChatField[] }
    msg = body.error ?? msg
    if (Array.isArray(body.fields)) fields = body.fields
  } catch {
    /* not JSON */
  }
  const retryAfter = Number(res.headers.get('retry-after'))
  return new ApiError(res.status, msg, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null, fields)
}

async function getJson<T>(path: string, signal?: AbortSignal, auth = false, cache?: RequestCache): Promise<T> {
  const headers = { Accept: 'application/json' }
  const res = await fetch(BASE + path, { signal, headers: auth ? withAuth(headers) : headers, cache })
  if (!res.ok) throw await toApiError(res)
  return (await res.json()) as T
}

export async function fetchServerTime(): Promise<number> {
  const res = await fetch(BASE + '/api/health', { cache: 'no-store' })
  return ((await res.json()) as { time: number }).time
}

export function fetchTile(z: number, x: number, y: number, signal?: AbortSignal): Promise<VehicleTile> {
  return getJson(`/api/vehicles/${z}/${x}/${y}`, signal)
}

/** `fresh`: loaded anew, past the caches of the browser and the server (pulled to refresh). */
export function fetchTrip(id: string, signal?: AbortSignal, fresh = false): Promise<TripDetails> {
  if (fresh) return getJson(`/api/trip?id=${encodeURIComponent(id)}&fresh=1`, signal, false, 'no-store')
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
  /** stops to pass through on the way (stop ids, in order), each with a minimum stay in minutes */
  via?: { id: string; stay: number }[]
  /** vehicles to use; omitted = all */
  modes?: ModeGroup[]
  /** bicycle, changes, step-free; omitted = the defaults */
  options?: PlanOptions
}

export function fetchPlan(q: PlanQuery, signal?: AbortSignal): Promise<JourneyPlan> {
  const params = new URLSearchParams({ from: q.from, to: q.to })
  for (const v of q.via ?? []) {
    params.append('via', v.id)
    params.append('viaStay', String(v.stay))
  }
  if (q.time !== undefined) params.set('time', String(Math.floor(q.time)))
  if (q.arriveBy) params.set('arriveBy', '1')
  if (q.modes) params.set('modes', q.modes.join(','))
  const o = q.options
  if (o?.bikes) params.set('bikes', '1')
  if (o && o.maxTransfers !== null) params.set('maxTransfers', String(o.maxTransfers))
  if (o?.transferTime) params.set('transferTime', String(o.transferTime))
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

/** Facilities, step-free access and elevators of a (German) station, from DB. */
export function fetchStationFacilities(id: string, signal?: AbortSignal): Promise<StationFacilities> {
  return getJson(`/api/station?id=${encodeURIComponent(id)}`, signal)
}

/** How late a line usually is over the week, in the areas (`delayArea`) it runs through. */
export function fetchDelays(mode: ModeGroup, line: string, areas: readonly string[], signal?: AbortSignal): Promise<DelayProfile> {
  const params = new URLSearchParams({ mode, line })
  for (const area of areas) params.append('area', area)
  return getJson(`/api/delays?${params}`, signal)
}

/** The delays in all of Germany, as a whole and by district. */
export function fetchGermanyStats(period: StatPeriod, signal?: AbortSignal): Promise<GermanyStats> {
  return getJson(`/api/stats?period=${period}`, signal)
}

/** The same for the map: cell by cell. */
export function fetchHeatStats(period: StatPeriod, filter: StatFilter, signal?: AbortSignal): Promise<HeatStats> {
  return getJson(`/api/stats/map?period=${period}&filter=${filter}`, signal)
}

/** The same by line; for `now` the latest vehicles instead. */
export function fetchLineStats(period: StatPeriod, filter: StatFilter, signal?: AbortSignal): Promise<LineStats> {
  return getJson(`/api/stats/lines?period=${period}&filter=${filter}`, signal)
}

/** Every vehicle with someone on board sharing their GPS position. */
export function fetchGps(signal?: AbortSignal): Promise<GpsFeed> {
  return getJson('/api/gps', signal)
}

async function postJson(path: string, body: unknown, keepalive = false): Promise<void> {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: withAuth({ 'content-type': 'application/json' }),
    body: JSON.stringify(body),
    // lets a check-out go through while the page is closing
    keepalive,
  })
  if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`)
}

/** Signed in, the account also learns about the ride (never the position): for its points and history. */
export interface RideFields {
  headsign: string | null
  /** stop where the check-in started */
  from: string | null
  /** alighting stop */
  to: string | null
  /** seconds late leaving the boarding stop / at the alighting stop (realtime data), null = unknown */
  depDelay: number | null
  arrDelay: number | null
  /** meters along the route since the position was first shared */
  meters: number | null
}

/** What the server says to a report or claim; `elsewhere`: the account is checked in on another device now. */
export interface CheckinAnswer {
  ok: boolean
  accepted?: boolean
  elsewhere?: boolean
}

/** `started`: when the check-in began (server time), so the newest check-in of an account wins. */
export function sendCheckin(report: CheckinReport & { started: number } & Partial<RideFields>): Promise<CheckinAnswer> {
  return postForJson('/api/checkin', report)
}

/** What a claim tells the account about the ride, so a ride without GPS still goes into its history. */
export type ClaimRide = Pick<CheckinReport, 'line' | 'mode' | 'color'> & RideFields

/** Signed in: tells the account that this device is checked in, also while it shares no position. */
export function sendCheckinClaim(trip: string, device: string, started: number, ride?: ClaimRide): Promise<CheckinAnswer> {
  return postForJson('/api/checkin/claim', { trip, device, started, ...ride })
}

export function sendCheckout(trip: string, device: string): Promise<void> {
  return postJson('/api/checkin/end', { trip, device }, true)
}

/* ---- chat ---- */

async function postForJson<T>(path: string, body: unknown, method = 'POST'): Promise<T> {
  const res = await fetch(BASE + path, {
    method,
    headers: withAuth({ 'content-type': 'application/json', Accept: 'application/json' }),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) throw await toApiError(res)
  return (await res.json()) as T
}

/** Messages of a vehicle's chat after message number `after` (0 = all the server keeps). */
export function fetchChat(trip: string, after: number, signal?: AbortSignal): Promise<ChatFeed> {
  return getJson(`/api/chat?${new URLSearchParams({ trip, after: String(after) })}`, signal)
}

/**
 * Posts a message; rejects with ApiError 422 (`fields`) when Jev finds it or the name offensive.
 * Signed in, the server takes name, picture and level from the account (`name` can be left out).
 */
export async function sendChatMessage(body: { trip: string; device: string; name?: string; text: string }): Promise<ChatMessage> {
  return (await postForJson<{ message: ChatMessage }>('/api/chat', body)).message
}

/** Has the server check a display name; resolves to the name as the server tidied it up. */
export async function checkChatName(device: string, name: string): Promise<string> {
  return (await postForJson<{ name: string }>('/api/chat/name', { device, name })).name
}

/* ---- account (sign-in with Google) ---- */

export function fetchAuthConfig(): Promise<AuthConfig> {
  return getJson('/api/auth/config')
}

/** Trades a Google ID token for a session; `name` = a chat name chosen before, used for a new account. */
export function signInWithGoogle(credential: string, name: string | null): Promise<SignInResult> {
  return postForJson('/api/auth/google', { credential, name })
}

/** Ends the session on the server (signing out on this device). */
export function endSession(): Promise<{ ok: true }> {
  return postForJson('/api/auth/logout', {})
}

export function fetchAccount(): Promise<AccountView> {
  return getJson('/api/me', undefined, true)
}

/** Every ride the account keeps, newest first (the account view only has the latest). */
export function fetchRides(signal?: AbortSignal): Promise<RideHistory> {
  return getJson('/api/me/rides', signal, true)
}

/** Deletes a finished ride from the history (with its points); resolves to the account as it is then. */
export function deleteRide(id: string): Promise<AccountView> {
  return postForJson(`/api/me/rides/${encodeURIComponent(id)}`, undefined, 'DELETE')
}

/** Rejects with ApiError 422 when Jev finds the name offensive. */
export function renameAccount(name: string): Promise<AccountView> {
  return postForJson('/api/me/name', { name })
}

export async function uploadPicture(picture: Blob): Promise<AccountView> {
  const res = await fetch(BASE + '/api/me/picture', {
    method: 'PUT',
    headers: withAuth({ 'content-type': picture.type || 'image/jpeg', Accept: 'application/json' }),
    body: picture,
  })
  if (!res.ok) throw await toApiError(res)
  return (await res.json()) as AccountView
}

/** Shows the picture of the Google account, or none (an uploaded one is deleted). */
export function choosePictureSource(source: 'google' | 'none'): Promise<AccountView> {
  return postForJson('/api/me/picture', { source })
}

/** Hands the server what this device knows about saved connections; resolves to the merged list of the account. */
export function syncSavedJourneys(state: SavedState): Promise<SavedState> {
  return postForJson('/api/me/saved', state)
}

export function deleteAccount(): Promise<{ ok: true }> {
  return postForJson('/api/me', undefined, 'DELETE')
}

/* ---- notifications (native apps) ---- */

/** Hands the server the device's push target, settings, journey and check-in; `push` false: it sends no notifications. */
export function sendWatch(sync: WatchSync): Promise<{ push: boolean }> {
  return postForJson<{ push: boolean }>('/api/watch', sync)
}

/** No more notifications for this device; the server forgets what it was sent. */
export function stopWatch(device: string): Promise<void> {
  return postJson('/api/watch/stop', { device }, true)
}
