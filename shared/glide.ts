import { distance } from './geo'
import type { LonLat } from './polyline'

/*
 * A vehicle's position is interpolated from times that change now and then:
 * every minute a new map tile brings fresh real-time data, and a selected
 * vehicle switches from the map data to its own, newer trip details (and back
 * when the selection ends). Each change can move the vehicle a bit forward or
 * back. Instead of jumping, the vehicle is drawn with the difference as an
 * offset that fades out quickly, while it keeps moving at its own speed.
 */

/** How long a glide takes. */
export const GLIDE_MS = 1000
/** Larger jumps are shown as they are: gliding across kilometres would only look odd. */
export const MAX_GLIDE_METERS = 2000
/** Smaller differences are not worth a glide. */
const MIN_GLIDE_METERS = 0.5

interface Glide {
  dLon: number
  dLat: number
  start: number
}

/** Running glides by vehicle id. Times are milliseconds of a monotonic clock (see FrameClock). */
export class Glides {
  private running = new Map<string, Glide>()

  get size(): number {
    return this.running.size
  }

  /** Where to draw a vehicle whose data puts it at `pos`. */
  apply(id: string, pos: LonLat, nowMs: number): LonLat {
    const g = this.running.get(id)
    if (!g) return pos
    const k = (nowMs - g.start) / GLIDE_MS
    if (k >= 1) {
      this.running.delete(id)
      return pos
    }
    // smoothstep: starts and ends without a jolt
    const rest = k <= 0 ? 1 : 1 - k * k * (3 - 2 * k)
    return [pos[0] + g.dLon * rest, pos[1] + g.dLat * rest]
  }

  /**
   * The vehicle's data changed: it was at `before` and is now at `after`, both
   * straight from the data for the same moment. It glides over from where it is
   * drawn right now, so a change in the middle of a glide does not jump either.
   */
  start(id: string, before: LonLat, after: LonLat, nowMs: number) {
    // the new data puts it where it was: a running glide simply goes on
    if (before[0] === after[0] && before[1] === after[1]) return
    const drawn = this.apply(id, before, nowMs)
    const d = distance(drawn, after)
    if (d < MIN_GLIDE_METERS || d > MAX_GLIDE_METERS) {
      this.running.delete(id)
      return
    }
    this.running.set(id, { dLon: drawn[0] - after[0], dLat: drawn[1] - after[1], start: nowMs })
  }

  /** Forgets finished glides, also of vehicles that are not drawn any more. */
  prune(nowMs: number) {
    for (const [id, g] of this.running) if (nowMs - g.start >= GLIDE_MS) this.running.delete(id)
  }
}

/** Longest step the glide clock takes per animation frame. */
export const MAX_FRAME_MS = 50

/**
 * Clock for glides that advances with the drawn frames, at most `MAX_FRAME_MS` each. A slow frame
 * (a sheet opening while the trip details arrive) would otherwise use up most of a glide at once,
 * and the vehicle would still jump. While nothing is drawn (hidden tab) glides wait.
 */
export class FrameClock {
  private t = 0
  private last: number | null = null

  now(): number {
    return this.t
  }

  /** Called once per animation frame with its timestamp. */
  tick(frameMs: number) {
    if (this.last !== null) this.t += Math.min(Math.max(0, frameMs - this.last), MAX_FRAME_MS)
    this.last = frameMs
  }
}
