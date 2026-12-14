import { distance } from './geo'
import type { LonLat } from './polyline'

/*
 * A vehicle's position is interpolated from times that change now and then:
 * every minute a new map tile brings fresh real-time data, and a selected
 * vehicle switches from the map data to its own, newer trip details (and back
 * when the selection ends). Each change can move the vehicle a bit forward or
 * back. Instead of jumping, the vehicle is drawn with the difference as an
 * offset that fades out quickly, while it keeps moving at its own speed.
 *
 * Mostly the newer data has it further back: real-time predictions only learn
 * about a delay once it has happened. A vehicle does not go back along its
 * route for that. It is drawn a few seconds of its run ahead of its data (the
 * lead) and goes on more slowly, or waits, until the data has caught up.
 */

/** How long a glide takes. */
export const GLIDE_MS = 1000
/** Larger jumps are shown as they are: gliding across kilometres would only look odd. */
export const MAX_GLIDE_METERS = 2000
/** Smaller differences are not worth a glide. */
const MIN_GLIDE_METERS = 0.5

/** Newer data that is further behind than this (in seconds of the run): the vehicle goes back after all. */
export const MAX_LEAD_SECONDS = 120
/** Less is not worth waiting for. */
const MIN_LEAD_SECONDS = 0.5
/** While its data catches up, a vehicle goes on at no more than this share of its speed ... */
export const WAITING_SPEED = 0.5
/** ... and slower if that is needed to be caught up within this long. With a longer lead it stands still. */
export const CATCH_UP_SECONDS = 60

/** How far ahead of its newer data a vehicle is drawn when the data has it `behind` seconds further back. */
export function leadFor(behind: number): number {
  return behind >= MIN_LEAD_SECONDS && behind <= MAX_LEAD_SECONDS ? behind : 0
}

/** Seconds of lead made up per second: 0.5 = half speed, 1 = standing still. */
function rateFor(lead: number): number {
  return 1 - Math.min(WAITING_SPEED, Math.max(0, 1 - lead / CATCH_UP_SECONDS))
}

/** Newer data of a vehicle, see `Glides.change`. */
export interface NewData {
  /** where it has the vehicle at `at` (server time, seconds) */
  position(at: number): LonLat | null
  /** seconds until it gets the vehicle to `p`: 0 when it is there or past it already, null when `p` is not on its route */
  secondsUntil(p: LonLat): number | null
}

interface Lead {
  /** seconds of its run the vehicle is drawn ahead of its data at `leadStart` */
  lead: number
  leadStart: number
  rate: number
}

interface Glide extends Lead {
  /** offset to where it was drawn when its data changed; fades out over GLIDE_MS from `start` */
  dLon: number
  dLat: number
  start: number
}

function leadAt(g: Lead, nowMs: number): number {
  return Math.max(0, Math.min(g.lead, g.lead - (g.rate * (nowMs - g.leadStart)) / 1000))
}

function offsetLeft(g: Glide, nowMs: number): number {
  if (g.dLon === 0 && g.dLat === 0) return 0
  const k = (nowMs - g.start) / GLIDE_MS
  if (k >= 1) return 0
  // smoothstep: starts and ends without a jolt
  return k <= 0 ? 1 : 1 - k * k * (3 - 2 * k)
}

/** Running glides by vehicle id. Times are milliseconds of a monotonic clock (performance.now()). */
export class Glides {
  private running = new Map<string, Glide>()

  get size(): number {
    return this.running.size
  }

  /**
   * Seconds the vehicle is drawn ahead of its data: it is drawn where its data
   * has it at now + lead (then shifted by `apply`).
   */
  lead(id: string, nowMs: number): number {
    const g = this.running.get(id)
    return g ? leadAt(g, nowMs) : 0
  }

  /** Where to draw a vehicle whose data puts it at `pos` (at now + lead). */
  apply(id: string, pos: LonLat, nowMs: number): LonLat {
    const g = this.running.get(id)
    if (!g) return pos
    const rest = offsetLeft(g, nowMs)
    if (rest === 0) {
      if (leadAt(g, nowMs) === 0) this.running.delete(id)
      return pos
    }
    return [pos[0] + g.dLon * rest, pos[1] + g.dLat * rest]
  }

  /**
   * The vehicle's data changed: it was at `before` and is now at `after`, both
   * straight from the data for the same moment (now + lead). It glides over
   * from where it is drawn right now, so a change in the middle of a glide does
   * not jump either. A lead it has keeps running down as before.
   */
  start(id: string, before: LonLat, after: LonLat, nowMs: number) {
    // the new data puts it where it was: a running glide simply goes on
    if (before[0] === after[0] && before[1] === after[1]) return
    const g = this.running.get(id)
    const lead = g && leadAt(g, nowMs) > 0 ? { lead: g.lead, leadStart: g.leadStart, rate: g.rate } : null
    this.place(id, this.apply(id, before, nowMs), after, nowMs, lead)
  }

  /**
   * The vehicle's data changed to `next`; `before` is where the old data has it
   * at the moment it is drawn for (now + lead). If the new data has it further
   * back, it waits for the data where it is drawn instead of going back
   * (unless that is more than MAX_LEAD_SECONDS back). Otherwise it glides over.
   * `now`: server time in seconds.
   */
  change(id: string, before: LonLat, next: NewData, now: number, nowMs: number) {
    const lead = this.lead(id, nowMs)
    const after = next.position(now + lead)
    // the new data has it where the old one did: whatever runs goes on
    if (!after || distance(before, after) < MIN_GLIDE_METERS) return
    const drawn = this.apply(id, before, nowMs)
    let wait = leadFor(next.secondsUntil(drawn) ?? 0)
    let then = wait > 0 ? next.position(now + wait) : null
    if (!then) {
      wait = 0
      then = lead > 0 ? next.position(now) : after
    }
    if (!then) {
      this.running.delete(id)
      return
    }
    this.place(id, drawn, then, nowMs, wait > 0 ? { lead: wait, leadStart: nowMs, rate: rateFor(wait) } : null)
  }

  /** Draws the vehicle at `drawn` now, from where its data has it at `then` (now + lead). */
  private place(id: string, drawn: LonLat, then: LonLat, nowMs: number, lead: Lead | null) {
    const d = distance(drawn, then)
    const glide = d >= MIN_GLIDE_METERS && d <= MAX_GLIDE_METERS
    if (!glide && !lead) {
      this.running.delete(id)
      return
    }
    this.running.set(id, {
      dLon: glide ? drawn[0] - then[0] : 0,
      dLat: glide ? drawn[1] - then[1] : 0,
      start: nowMs,
      ...(lead ?? { lead: 0, leadStart: nowMs, rate: 1 }),
    })
  }

  /** Forgets finished glides, also of vehicles that are not drawn any more. */
  prune(nowMs: number) {
    for (const [id, g] of this.running) if (offsetLeft(g, nowMs) === 0 && leadAt(g, nowMs) === 0) this.running.delete(id)
  }
}
