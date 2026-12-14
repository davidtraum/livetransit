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
 * about a delay once it has happened. A vehicle does not move for that, e.g.
 * when it is tapped and its newer trip details arrive. It is drawn a few
 * seconds of its run ahead of its data (the lead), goes on at almost its own
 * speed and stands at the next stop until the data has caught up. One that
 * newer data has further ahead goes on a bit faster until it has caught up.
 */

/** How long a glide takes. */
export const GLIDE_MS = 1000
/** Larger jumps are shown as they are: gliding across kilometres would only look odd. */
export const MAX_GLIDE_METERS = 2000
/** Smaller differences are not worth a glide. */
const MIN_GLIDE_METERS = 0.5

/** Newer data that has the vehicle further away than this (in seconds of its run): it goes over after all. */
export const MAX_LEAD_SECONDS = 120
/** Less is not worth a lead. */
const MIN_LEAD_SECONDS = 0.5
/** Share of its speed a vehicle drawn ahead of its data goes on at, besides standing longer at the next stop. */
export const AHEAD_SPEED = 0.9
/** Share of its speed a vehicle drawn behind its data goes on at, to catch up. */
export const BEHIND_SPEED = 1.2

/** How far ahead of its newer data (negative: behind it) a vehicle is drawn when it is `ahead` seconds of its run ahead of it. */
export function leadFor(ahead: number): number {
  const a = Math.abs(ahead)
  return a >= MIN_LEAD_SECONDS && a <= MAX_LEAD_SECONDS ? ahead : 0
}

/** Newer data of a vehicle, see `Glides.change`. Times are server time in seconds. */
export interface NewData {
  /** where it has the vehicle at `at` */
  position(at: number): LonLat | null
  /** seconds of its run `p` lies ahead of where it has the vehicle now (negative: behind), null when `p` is not on its route */
  secondsAhead(p: LonLat): number | null
  /** the first moment from `at` on at which it has the vehicle standing (at a stop) */
  nextStand(at: number): number
}

interface Lead {
  /** seconds of its run the vehicle is drawn ahead of its data (negative: behind) at `leadStart` */
  lead: number
  leadStart: number
  /** seconds after `leadStart` at which its data has it standing at the next stop: there it waits for the data */
  stopIn: number
}

interface Glide extends Lead {
  /** offset to where it was drawn when its data changed; fades out over GLIDE_MS from `start` */
  dLon: number
  dLat: number
  start: number
}

function leadAt(g: Lead, nowMs: number): number {
  const s = Math.max(0, (nowMs - g.leadStart) / 1000)
  // ahead: a bit slower, and standing still once it got to the stop
  if (g.lead > 0) return Math.max(0, Math.min(g.lead - (1 - AHEAD_SPEED) * s, g.stopIn - s))
  if (g.lead < 0) return Math.min(0, g.lead + (BEHIND_SPEED - 1) * s)
  return 0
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
   * Seconds the vehicle is drawn ahead of its data (negative: behind): it is
   * drawn where its data has it at now + lead (then shifted by `apply`).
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
    const lead = g && leadAt(g, nowMs) !== 0 ? { lead: g.lead, leadStart: g.leadStart, stopIn: g.stopIn } : null
    this.place(id, this.apply(id, before, nowMs), after, nowMs, lead)
  }

  /**
   * The vehicle's data changed to `next`; `before` is where the old data has it
   * at the moment it is drawn for (now + lead). It stays where it is drawn and
   * goes on from there with a lead on its new data (see above), unless the new
   * data has it more than MAX_LEAD_SECONDS away or off its route: then it glides
   * over. `now`: server time in seconds.
   */
  change(id: string, before: LonLat, next: NewData, now: number, nowMs: number) {
    const lead = this.lead(id, nowMs)
    const after = next.position(now + lead)
    // the new data has it where the old one did: whatever runs goes on
    if (!after || distance(before, after) < MIN_GLIDE_METERS) return
    const drawn = this.apply(id, before, nowMs)
    let ahead = leadFor(next.secondsAhead(drawn) ?? 0)
    let then = ahead !== 0 ? next.position(now + ahead) : null
    if (!then) {
      ahead = 0
      then = lead !== 0 ? next.position(now) : after
    }
    if (!then) {
      this.running.delete(id)
      return
    }
    const stopIn = ahead > 0 ? next.nextStand(now + ahead) - now : Infinity
    this.place(id, drawn, then, nowMs, ahead !== 0 ? { lead: ahead, leadStart: nowMs, stopIn } : null)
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
      ...(lead ?? { lead: 0, leadStart: nowMs, stopIn: Infinity }),
    })
  }

  /** Forgets finished glides, also of vehicles that are not drawn any more. */
  prune(nowMs: number) {
    for (const [id, g] of this.running) if (offsetLeft(g, nowMs) === 0 && leadAt(g, nowMs) === 0) this.running.delete(id)
  }
}
