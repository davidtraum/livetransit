import { ALL_MODE_GROUPS } from '../../shared/modes'
import type { CheckinReport, GpsFeed, GpsVehicle, ModeGroup } from '../../shared/types'

/** Fixes older than this are dropped (the app stops using them after 60 s anyway). */
export const FIX_TTL_SECONDS = 90
/** Reports less accurate than this are ignored. */
const MAX_ACCURACY = 150
/** Faster reports from one device are ignored. */
const MIN_REPORT_INTERVAL = 2
/** Hard caps so a flood of fake devices cannot eat the memory. */
const MAX_DEVICES = 20_000
const MAX_FIXES_PER_VEHICLE = 5

interface Entry {
  trip: string
  line: string
  mode: ModeGroup
  color: string | null
  lat: number
  lon: number
  acc: number
  /** server time of the fix */
  time: number
  /** server time the report came in */
  received: number
}

/**
 * Latest position of every checked-in device. Keyed by device, so a device can
 * only ever be on one vehicle: a report for another trip moves it there.
 * Kept in memory only: a fix is worthless after a minute anyway.
 */
export class CheckinStore {
  private devices = new Map<string, Entry>()
  private prunedAt = 0

  report(r: CheckinReport, now: number): boolean {
    this.prune(now)
    if (r.acc > MAX_ACCURACY) return false
    const prev = this.devices.get(r.device)
    if (prev && prev.trip === r.trip && now - prev.received < MIN_REPORT_INTERVAL) return false
    if (!prev && this.devices.size >= MAX_DEVICES) return false
    this.devices.set(r.device, {
      trip: r.trip,
      line: r.line,
      mode: r.mode,
      color: r.color,
      lat: r.lat,
      lon: r.lon,
      acc: r.acc,
      time: now - r.age,
      received: now,
    })
    return true
  }

  /** Check-out: the device's position disappears right away. */
  end(device: string, trip: string) {
    if (this.devices.get(device)?.trip === trip) this.devices.delete(device)
  }

  /** Devices sharing a position on `trip` right now (a fix at most `maxAge` seconds old). */
  sharing(trip: string, now: number, maxAge: number): string[] {
    const out: string[] = []
    for (const [device, e] of this.devices) if (e.trip === trip && now - e.time <= maxAge) out.push(device)
    return out
  }

  snapshot(now: number): GpsFeed {
    this.prune(now, true)
    const byTrip = new Map<string, GpsVehicle>()
    for (const e of this.devices.values()) {
      let v = byTrip.get(e.trip)
      if (!v) {
        v = { trip: e.trip, line: e.line, mode: e.mode, color: e.color, fixes: [] }
        byTrip.set(e.trip, v)
      }
      v.fixes.push({ lat: round(e.lat, 6), lon: round(e.lon, 6), acc: Math.round(e.acc), time: round(e.time, 1) })
    }
    for (const v of byTrip.values()) {
      v.fixes.sort((a, b) => b.time - a.time)
      v.fixes.length = Math.min(v.fixes.length, MAX_FIXES_PER_VEHICLE)
    }
    return { generatedAt: now, vehicles: [...byTrip.values()] }
  }

  get size() {
    return this.devices.size
  }

  private prune(now: number, force = false) {
    if (!force && now - this.prunedAt < 1) return
    this.prunedAt = now
    for (const [k, e] of this.devices) if (now - e.time > FIX_TTL_SECONDS) this.devices.delete(k)
  }
}

const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits

const DEVICE = /^[A-Za-z0-9-]{8,64}$/
const COLOR = /^[0-9a-fA-F]{6}$/

/** Validates a POST /api/checkin body; null if it is not a usable report. */
export function parseReport(body: unknown): CheckinReport | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const num = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null)
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null)

  const trip = str(b.trip, 300)
  const device = typeof b.device === 'string' && DEVICE.test(b.device) ? b.device : null
  const line = str(b.line, 40)
  const mode = ALL_MODE_GROUPS.includes(b.mode as ModeGroup) ? (b.mode as ModeGroup) : null
  const color = typeof b.color === 'string' && COLOR.test(b.color) ? b.color : null
  const lat = num(b.lat, -90, 90)
  const lon = num(b.lon, -180, 180)
  const acc = num(b.acc, 0, 10_000)
  const age = num(b.age ?? 0, 0, 60)
  if (!trip || !device || !line || !mode || lat === null || lon === null || acc === null || age === null) return null
  return { trip, device, line, mode, color, lat, lon, acc, age }
}

/** Validates a POST /api/checkin/end body. */
export function parseEnd(body: unknown): { trip: string; device: string } | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (typeof b.trip !== 'string' || b.trip.length === 0 || b.trip.length > 300) return null
  if (typeof b.device !== 'string' || !DEVICE.test(b.device)) return null
  return { trip: b.trip, device: b.device }
}

/** A check-in holder that has not been heard of for this long no longer blocks others. */
export const HOLDER_STALE_SECONDS = 5 * 60

export type ClaimResult =
  /** this device holds the account's check-in; `displaced`: the device that held it until now */
  | { ok: true; displaced: { device: string; trip: string } | null }
  /** a check-in started later on another device of the account holds it */
  | { ok: false }

/**
 * One check-in per account: of the devices signed in to one account, only
 * the one whose check-in started last may share a position. Kept in memory
 * only; after a restart the next claim simply takes over again.
 */
export class CheckinHolder {
  private holder: { device: string; trip: string; started: number; seen: number } | null = null

  /** `started`: when the device's check-in began (server time); 0 when unknown (older apps). */
  claim(device: string, trip: string, started: number, now: number): ClaimResult {
    const h = this.holder
    const free = !h || h.device === device || started >= h.started || now - h.seen > HOLDER_STALE_SECONDS
    if (!free) return { ok: false }
    const displaced = h && h.device !== device ? { device: h.device, trip: h.trip } : null
    this.holder = { device, trip, started, seen: now }
    return { ok: true, displaced }
  }

  /** Check-out of `device`; false if another device holds the account's check-in (its ride goes on). */
  release(device: string): boolean {
    if (this.holder && this.holder.device !== device) return false
    this.holder = null
    return true
  }
}

/** When the check-in of a report or claim began; 0 when the app does not say (older versions). */
export function parseStarted(body: unknown): number {
  const v = body && typeof body === 'object' ? (body as Record<string, unknown>).started : undefined
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0
}

/** Validates a POST /api/checkin/claim body. */
export function parseClaim(body: unknown): { trip: string; device: string; started: number } | null {
  const end = parseEnd(body)
  return end && { ...end, started: parseStarted(body) }
}
