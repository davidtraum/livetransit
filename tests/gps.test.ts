import { beforeEach, describe, expect, it, vi } from 'vitest'
import { gpsPositionAt } from '../shared/checkin'
import { distance, positionAt, prepareSegment } from '../shared/geo'
import { encodePolyline, type LonLat } from '../shared/polyline'
import type { GpsFeed } from '../shared/types'

let feed: GpsFeed = { generatedAt: 0, vehicles: [] }
let now = 0
vi.mock('../app/src/lib/api', () => ({ fetchGps: async () => feed }))
vi.mock('../app/src/lib/clock', () => ({ serverNow: () => now }))

const { gpsPlacement, onGpsMove, setOwnFix, startGpsFeed } = await import('../app/src/composables/useGps')

// one hop running east along 50°N, 1000 → 1200
const A: LonLat = [8.0, 50.0]
const B: LonLat = [8.04, 50.0]
const segs = [prepareSegment({ dep: 1000, arr: 1200, from: 'A', to: 'B', poly: encodePolyline([A, B]) }, 5)]
const along = (k: number): LonLat => [A[0] + (B[0] - A[0]) * k, A[1]]
const meta = { trip: 'trip-1', line: 'S1', mode: 'suburban' as const, color: null }
// really at 40 % of the hop at 1100, where the timetable has it at 1080: 20 s behind
const fix = { lat: along(0.4)[1], lon: along(0.4)[0], acc: 10, time: 1100 }

const moves: { id: string; before: LonLat; after: LonLat }[] = []
onGpsMove((id, before, after) => moves.push({ id, before, after }))

// the feed is only read while the app is visible
vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined, removeEventListener: () => undefined })
async function poll(vehicles: GpsFeed['vehicles']) {
  feed = { generatedAt: now, vehicles }
  const stop = startGpsFeed()
  await new Promise((resolve) => setTimeout(resolve, 0))
  stop()
}

describe('switching between shared GPS and the estimated position', () => {
  beforeEach(() => {
    moves.length = 0
  })

  it('glides from the estimate to the own GPS and back once the fix is too old', () => {
    now = 1100
    expect(gpsPlacement('trip-1', segs, now)).toBeNull()
    setOwnFix(meta, fix)
    const g = gpsPlacement('trip-1', segs, now)!
    expect(g.lag).toBeCloseTo(20, 0)
    // from where the estimate had it to where the GPS has it, at the same moment
    expect(moves).toHaveLength(1)
    expect(moves[0].before).toEqual(positionAt(segs, now)!.pos)
    expect(distance(moves[0].after, along(0.4))).toBeLessThan(5)

    // a minute without a new fix: back to the estimate, gliding over from the GPS position
    moves.length = 0
    now = 1161
    expect(gpsPlacement('trip-1', segs, now)).toBeNull()
    expect(moves).toHaveLength(1)
    expect(moves[0].before).toEqual(gpsPositionAt(segs, g, now).pos)
    expect(moves[0].after).toEqual(positionAt(segs, now)!.pos)
    setOwnFix(null, null)
  })

  it('glides over when someone else on board starts sharing, and back when they check out', async () => {
    now = 1100
    await poll([])
    expect(gpsPlacement('trip-2', segs, now)).toBeNull()
    await poll([{ ...meta, trip: 'trip-2', fixes: [fix] }])
    expect(gpsPlacement('trip-2', segs, now)).not.toBeNull()
    expect(moves).toEqual([{ id: 'trip-2', before: positionAt(segs, now)!.pos, after: expect.anything() }])

    moves.length = 0
    now = 1102
    await poll([])
    expect(gpsPlacement('trip-2', segs, now)).toBeNull()
    expect(moves).toHaveLength(1)
    expect(moves[0].after).toEqual(positionAt(segs, now)!.pos)
    // and then nothing more to do for it
    moves.length = 0
    expect(gpsPlacement('trip-2', segs, now + 5)).toBeNull()
    expect(moves).toHaveLength(0)
  })

  it('does not move a vehicle while its fixes stay the same', () => {
    now = 1100
    setOwnFix({ ...meta, trip: 'trip-3' }, fix)
    const g = gpsPlacement('trip-3', segs, now)
    moves.length = 0
    // recomputed a bit later with the same fix: same place for the same moment
    expect(gpsPlacement('trip-3', segs, now + 3)).toEqual(g)
    expect(moves.every((m) => m.before[0] === m.after[0] && m.before[1] === m.after[1])).toBe(true)
    setOwnFix(null, null)
  })
})
