/**
 * Minimal client for the MOTIS API served by Transitous (https://transitous.org).
 * Only the fields we actually use are typed.
 */

import { ALL_MODE_GROUPS, upstreamModesFor } from '../../shared/modes'
import type { PlanOptions } from '../../shared/planOptions'
import { DATA_ZOOMS, type Bounds } from '../../shared/tiles'
import type { ModeGroup } from '../../shared/types'

export interface UpPlace {
  name: string
  stopId?: string
  lat: number
  lon: number
  arrival?: string
  departure?: string
  scheduledArrival?: string
  scheduledDeparture?: string
  track?: string
  scheduledTrack?: string
  cancelled?: boolean
  /* stops and stop times only */
  importance?: number
  modes?: string[]
  pickupType?: string
  dropoffType?: string
}

export interface UpTripSegment {
  trips: { tripId: string; displayName?: string; routeShortName?: string }[]
  routeColor?: string
  mode: string
  from: UpPlace
  to: UpPlace
  departure: string
  arrival: string
  scheduledDeparture: string
  scheduledArrival: string
  realTime: boolean
  polyline: string
}

export interface UpLeg {
  mode: string
  from: UpPlace
  to: UpPlace
  intermediateStops?: UpPlace[]
  legGeometry?: { points: string; precision: number }
  headsign?: string
  routeColor?: string
  routeTextColor?: string
  agencyName?: string
  tripId?: string
  displayName?: string
  routeShortName?: string
  /** the train number in the German timetable, e.g. "028514" */
  tripShortName?: string
  realTime?: boolean
  cancelled?: boolean
}

export interface UpItinerary {
  legs: UpLeg[]
}

export interface UpPlanLeg extends UpLeg {
  startTime: string
  endTime: string
  scheduledStartTime?: string
  scheduledEndTime?: string
  distance?: number
  /** first / last stop of the vehicle's whole run */
  tripFrom?: UpPlace
  tripTo?: UpPlace
}

export interface UpPlanItinerary {
  startTime: string
  endTime: string
  transfers: number
  legs: UpPlanLeg[]
}

export interface UpPlan {
  itineraries: UpPlanItinerary[]
  direct?: UpPlanItinerary[]
  previousPageCursor?: string
  nextPageCursor?: string
}

export interface UpMatch {
  type: 'STOP' | 'ADDRESS' | 'PLACE'
  name: string
  id: string
  lat: number
  lon: number
  areas?: { name: string; adminLevel?: number; matched?: boolean; default?: boolean }[]
  modes?: string[]
}

export interface UpStopTime {
  place: UpPlace
  mode: string
  realTime: boolean
  headsign?: string
  tripFrom?: { name: string }
  tripTo?: { name: string }
  tripId: string
  displayName?: string
  routeShortName?: string
  tripShortName?: string
  cancelled?: boolean
  tripCancelled?: boolean
}

export interface UpStopTimes {
  stopTimes: UpStopTime[]
  place: UpPlace
  nextPageCursor?: string
}

export interface UpRoute {
  mode: string
  routeShortName?: string
}

export interface UpStopDetails {
  place: UpPlace
  routes: UpRoute[]
}

export class UpstreamError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

/*
 * Being a good API citizen. Transitous is a free community service and answers
 * bursts with 429. Per isolate we:
 *   - run at most MAX_CONCURRENT upstream calls at a time (the rest wait in line)
 *   - stop calling entirely for a while after a 429 (honouring Retry-After)
 */
const MAX_CONCURRENT = 3
const DEFAULT_COOLDOWN_SECONDS = 20
/** Longest a call waits for a free slot before giving up as "busy". */
const MAX_QUEUE_WAIT_MS = 10_000
/** A slot older than this belongs to a request the runtime has cancelled; reclaim it. */
const SLOT_EXPIRY_MS = 20_000
let cooldownUntil = 0

/*
 * Workers cancel a request that awaits a promise resolved by another request,
 * so waiting is done by polling shared state with timers instead of handing
 * promises between requests.
 */
const slots = new Set<{ since: number }>()
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function freeSlots(): number {
  const now = Date.now()
  for (const s of slots) if (now - s.since > SLOT_EXPIRY_MS) slots.delete(s)
  return MAX_CONCURRENT - slots.size
}

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + MAX_QUEUE_WAIT_MS
  while (freeSlots() <= 0) {
    if (Date.now() > deadline) throw rateLimited()
    await sleep(40 + Math.random() * 60)
  }
  const slot = { since: Date.now() }
  slots.add(slot)
  try {
    return await fn()
  } finally {
    slots.delete(slot)
  }
}

/** Seconds until the upstream may be called again (0 = now). */
export function upstreamCooldown(): number {
  return Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000))
}

/** For tests. */
export function resetUpstreamState() {
  cooldownUntil = 0
  slots.clear()
}

function rateLimited(): UpstreamError {
  return new UpstreamError(429, 'rate limited')
}

export class Upstream {
  constructor(private env: Env) {}

  private async get<T>(path: string, params: Record<string, string | number>, timeoutMs = 12_000): Promise<T> {
    if (upstreamCooldown() > 0) throw rateLimited()
    const url = new URL(path, this.env.UPSTREAM_BASE)
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v))
    return withSlot(async () => {
      // the cooldown may have started while this call was waiting for a slot
      if (upstreamCooldown() > 0) throw rateLimited()
      const res = await fetch(url, {
        headers: { 'User-Agent': this.env.USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 300) : DEFAULT_COOLDOWN_SECONDS
        cooldownUntil = Date.now() + seconds * 1000
        await res.body?.cancel()
        throw rateLimited()
      }
      if (!res.ok) {
        let msg = `upstream ${res.status}`
        try {
          const body = (await res.json()) as { error?: string }
          if (body?.error) msg = body.error
        } catch {
          /* ignore non-JSON error bodies */
        }
        throw new UpstreamError(res.status, msg)
      }
      return (await res.json()) as T
    })
  }

  /** Trip segments inside a bounding box and time window. */
  tripSegments(opts: {
    south: number
    west: number
    north: number
    east: number
    zoom: number
    precision: number
    start: number
    end: number
    timeoutMs?: number
  }): Promise<UpTripSegment[]> {
    return this.get(
      '/api/v6/map/trips',
      {
        zoom: opts.zoom,
        min: `${opts.south.toFixed(5)},${opts.west.toFixed(5)}`,
        max: `${opts.north.toFixed(5)},${opts.east.toFixed(5)}`,
        startTime: new Date(opts.start * 1000).toISOString(),
        endTime: new Date(opts.end * 1000).toISOString(),
        precision: opts.precision,
        language: 'de',
      },
      // give up early: the caller then serves the last good tile instead
      opts.timeoutMs ?? 8_000,
    )
  }

  /** Every vehicle of any kind under way at one moment, each with the hop it is on (its shape is of no use). */
  vehiclesAt(b: Bounds, at: number): Promise<UpTripSegment[]> {
    const start = Math.floor(at)
    return this.tripSegments({ ...b, zoom: DATA_ZOOMS[10].upstreamZoom, precision: 0, start, end: start, timeoutMs: 20_000 })
  }

  trip(tripId: string): Promise<UpItinerary> {
    return this.get('/api/v6/trip', { tripId, language: 'de' })
  }

  /**
   * Connections between two places (stop id or "lat,lon"), optionally through
   * via stops (stop ids) with a minimum stay in minutes each.
   */
  plan(opts: {
    from: string
    to: string
    time: number
    arriveBy: boolean
    cursor?: string
    via?: { id: string; stay: number }[]
    /** vehicles to use; omitted = all */
    modes?: readonly ModeGroup[]
  } & Partial<PlanOptions>): Promise<UpPlan> {
    const params: Record<string, string | number> = {
      fromPlace: opts.from,
      toPlace: opts.to,
      time: new Date(opts.time * 1000).toISOString(),
      arriveBy: String(opts.arriveBy),
      transitModes: upstreamModesFor(opts.modes ?? ALL_MODE_GROUPS).join(','),
      detailedTransfers: 'false',
      numItineraries: 5,
      language: 'de',
    }
    if (opts.via?.length) {
      params.via = opts.via.map((v) => v.id).join(',')
      params.viaMinimumStay = opts.via.map((v) => v.stay).join(',')
    }
    if (opts.bikes) params.requireBikeTransport = 'true'
    // 0 = direct connections only
    if (opts.maxTransfers !== undefined && opts.maxTransfers !== null) params.maxTransfers = opts.maxTransfers
    if (opts.transferTime) params.additionalTransferTime = opts.transferTime
    if (opts.cursor) params.pageCursor = opts.cursor
    return this.get('/api/v6/plan', params, 15_000)
  }

  /** Stations in a bounding box, platforms and feeds of one place grouped into one entry. */
  stops(b: { south: number; west: number; north: number; east: number }): Promise<UpPlace[]> {
    return this.get('/api/v6/map/stops', {
      min: `${b.south.toFixed(5)},${b.west.toFixed(5)}`,
      max: `${b.north.toFixed(5)},${b.east.toFixed(5)}`,
      grouped: 'true',
      language: 'de',
    })
  }

  /** Next departures or arrivals; includes the stop's other platforms and same-named stops of other feeds. */
  stopTimes(stopId: string, arrivals: boolean, n: number, cursor?: string): Promise<UpStopTimes> {
    const params: Record<string, string | number> = { stopId, n, language: 'de', withAlerts: 'false' }
    if (arrivals) {
      params.arriveBy = 'true'
      // arriveBy alone would look into the past
      params.direction = 'LATER'
    }
    if (cursor) params.pageCursor = cursor
    return this.get('/api/v6/stoptimes', params)
  }

  /** Station metadata and every route serving it. */
  stopDetails(stopId: string): Promise<UpStopDetails> {
    return this.get('/api/v6/stop', { stopId, language: 'de' })
  }

  geocode(text: string, lat?: number, lon?: number, numResults = 8): Promise<UpMatch[]> {
    const params: Record<string, string | number> = { text, language: 'de', numResults }
    if (lat !== undefined && lon !== undefined) {
      params.place = `${lat.toFixed(3)},${lon.toFixed(3)}`
      params.placeBias = 3
    }
    return this.get('/api/v1/geocode', params)
  }
}

export function toEpoch(iso: string | undefined | null): number | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? Math.round(ms / 1000) : null
}

export function normalizeColor(c: string | undefined | null): string | null {
  if (!c) return null
  const hex = c.replace(/^#/, '').toLowerCase()
  return /^[0-9a-f]{6}$/.test(hex) ? hex : null
}
