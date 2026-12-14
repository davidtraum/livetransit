import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TripDetails, TripStop } from '../shared/types'
import type { ActiveCheckin } from '../app/src/composables/useCheckin'

const T = 1_800_000_000
const min = (m: number) => T + m * 60
let now = min(5)

vi.mock('../app/src/lib/storage', () => ({
  loadJson: async (_key: string, fallback: unknown) => fallback,
  saveJson: () => undefined,
}))
vi.mock('../app/src/lib/clock', async (original) => ({
  ...(await original<typeof import('../app/src/lib/clock')>()),
  serverNow: () => now,
}))
vi.mock('../app/src/lib/api', async (original) => ({
  ...(await original<typeof import('../app/src/lib/api')>()),
  fetchTrip: async () => {
    throw new Error('offline')
  },
  fetchPlan: async () => ({ journeys: [], earlier: null, later: null }),
}))
// the check-in itself (GPS, server) does not matter here, only which vehicle it is on
vi.mock('../app/src/composables/useCheckin', async () => {
  const { shallowRef } = await import('vue')
  return { checkin: shallowRef<ActiveCheckin | null>(null) }
})

const { checkin } = await import('../app/src/composables/useCheckin')
const { activeJourney, endJourney, followJourney, followNewCheckin } = await import('../app/src/composables/useJourney')
const { journeyOf, rideOnTrip } = await import('../app/src/lib/journey')

function tripStop(id: string, name: string, arr: number | null, dep: number | null): TripStop {
  return { id, name, lat: 49, lon: 8, arr, dep, scheduledArr: arr, scheduledDep: dep, track: null, trackChanged: false, cancelled: false }
}

function trip(id: string, line: string, stops: TripStop[]): TripDetails {
  return {
    id,
    line,
    mode: 'regional',
    color: null,
    textColor: null,
    headsign: stops[stops.length - 1].name,
    operator: null,
    realtime: true,
    cancelled: false,
    stops,
    segments: [],
    precision: 5,
    generatedAt: T,
  }
}

/** Frankfurt → Darmstadt → Heidelberg → Karlsruhe, now between Frankfurt and Darmstadt. */
const re = trip('re', 'RE 60', [
  tripStop('F', 'Frankfurt Hbf', null, min(0)),
  tripStop('D', 'Darmstadt Hbf', min(18), min(19)),
  tripStop('H', 'Heidelberg Hbf', min(50), min(51)),
  tripStop('K', 'Karlsruhe Hbf', min(80), null),
])

function checkIn(t: TripDetails, alightIndex: number, boardIndex: number | null): ActiveCheckin {
  return {
    tripId: t.id,
    line: t.line,
    mode: t.mode,
    color: t.color,
    headsign: t.headsign,
    alightIndex,
    alightName: t.stops[alightIndex].name,
    boardName: boardIndex === null ? null : t.stops[boardIndex].name,
    boardIndex,
    routeStart: null,
    startedAt: now,
    deadline: min(120),
  }
}

describe('checking in to a vehicle directly', () => {
  beforeEach(() => {
    now = min(5)
    checkin.value = null
    endJourney()
  })

  it('makes the ride the journey you are on when there is none', () => {
    checkin.value = checkIn(re, 2, 0)
    expect(followNewCheckin(re)).toBe(true)
    const a = activeJourney.value
    expect(a).not.toBeNull()
    expect(a!.fromLabel).toBe('Frankfurt Hbf')
    expect(a!.toLabel).toBe('Heidelberg Hbf')
    expect(a!.goal).toMatchObject({ name: 'Heidelberg Hbf', id: 'H', tripId: 're' })
    const rides = a!.journey.legs.filter((l) => l.kind === 'transit')
    expect(rides).toHaveLength(1)
    expect(rides[0]).toMatchObject({ tripId: 're', line: 'RE 60', from: { id: 'F' }, to: { id: 'H' } })
  })

  it('boards where the vehicle last was when the stop is not known', () => {
    checkin.value = checkIn(re, 3, null)
    expect(followNewCheckin(re)).toBe(true)
    expect(activeJourney.value!.fromLabel).toBe('Frankfurt Hbf')
    expect(activeJourney.value!.toLabel).toBe('Karlsruhe Hbf')
  })

  it('leaves a journey that is on as it is', () => {
    const planned = journeyOf([rideOnTrip(re, 1, 3)])
    followJourney(planned, { fromLabel: 'Darmstadt', toLabel: 'Karlsruhe' })
    const before = activeJourney.value
    checkin.value = checkIn(re, 2, 0)
    expect(followNewCheckin(re)).toBe(false)
    expect(activeJourney.value).toBe(before)
  })

  it('does nothing when the check-in is on another vehicle', () => {
    checkin.value = { ...checkIn(re, 2, 0), tripId: 'other' }
    expect(followNewCheckin(re)).toBe(false)
    expect(activeJourney.value).toBeNull()
  })

  it('does nothing without a check-in', () => {
    expect(followNewCheckin(re)).toBe(false)
    expect(activeJourney.value).toBeNull()
  })
})
