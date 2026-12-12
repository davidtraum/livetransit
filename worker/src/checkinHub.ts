import { DurableObject } from 'cloudflare:workers'
import type { CheckinReport, GpsFeed } from '../../shared/types'
import { CheckinStore } from './checkins'

/**
 * One instance for everybody: holds the latest fix of every checked-in device.
 * A single object sees all devices, which is what keeps one device on one
 * vehicle. Reports come every few seconds per device and the feed is cached at
 * the edge, so one object carries thousands of people on board.
 */
export class CheckinHub extends DurableObject<Env> {
  private store = new CheckinStore()

  report(r: CheckinReport): boolean {
    return this.store.report(r, Date.now() / 1000)
  }

  end(device: string, trip: string): void {
    this.store.end(device, trip)
  }

  snapshot(): GpsFeed {
    return this.store.snapshot(Date.now() / 1000)
  }
}
