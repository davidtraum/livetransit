import { describe, expect, it, vi } from 'vitest'
import type { TripDetails, TripStop } from '../shared/types'

const T = 1_800_000_000
const min = (m: number) => T + m * 60

vi.mock('../app/src/lib/storage', () => ({
  loadJson: async (_key: string, fallback: unknown) => fallback,
  saveJson: () => undefined,
}))
vi.mock('../app/src/lib/clock', async (original) => ({
  ...(await original<typeof import('../app/src/lib/clock')>()),
  serverNow: () => min(5),
}))
/** what the server answers next, and how it was asked */
const answers: TripDetails[] = []
const asked: { id: string; fresh: boolean }[] = []
vi.mock('../app/src/lib/api', async (original) => ({
  ...(await original<typeof import('../app/src/lib/api')>()),
  fetchTrip: async (id: string, _signal?: AbortSignal, fresh = false) => {
    asked.push({ id, fresh })
    const next = answers.shift()
    if (!next) throw new Error('offline')
    return next
  },
}))
vi.mock('../app/src/composables/useCheckin', async () => {
  const { shallowRef } = await import('vue')
  return { checkin: shallowRef(null) }
})

const { followJourney, journeyDataAt, journeyTrips, reloadJourney } = await import('../app/src/composables/useJourney')
const { journeyOf, rideOnTrip } = await import('../shared/journey')

function tripStop(id: string, name: string, arr: number | null, dep: number | null): TripStop {
  return { id, name, lat: 49, lon: 8, arr, dep, scheduledArr: arr, scheduledDep: dep, track: null, trackChanged: false, cancelled: false }
}

/** Frankfurt → Darmstadt, as the server had it at `generatedAt`. */
function re(generatedAt: number): TripDetails {
  const stops = [tripStop('F', 'Frankfurt Hbf', null, min(0)), tripStop('D', 'Darmstadt Hbf', min(18), null)]
  return {
    id: 're',
    line: 'RE 60',
    mode: 'regional',
    color: null,
    textColor: null,
    headsign: 'Darmstadt Hbf',
    operator: null,
    realtime: true,
    cancelled: false,
    stops,
    segments: [],
    precision: 5,
    generatedAt,
  }
}

describe('pulling to refresh', () => {
  it('loads anew past the caches and keeps the newest answer', async () => {
    answers.push(re(T))
    followJourney(journeyOf([rideOnTrip(re(T), 0, 1)]), { fromLabel: 'Frankfurt', toLabel: 'Darmstadt' })
    await vi.waitFor(() => expect(journeyTrips.value.re?.generatedAt).toBe(T))
    expect(asked).toEqual([{ id: 're', fresh: false }])
    expect(journeyDataAt.value).toBe(T)

    answers.push(re(T + 40))
    expect(await reloadJourney()).toBe(true)
    expect(asked[1]).toEqual({ id: 're', fresh: true })
    expect(journeyDataAt.value).toBe(T + 40)

    // an older answer (still in some cache) does not undo it
    answers.push(re(T + 30))
    expect(await reloadJourney()).toBe(true)
    expect(journeyDataAt.value).toBe(T + 40)
  })
})
