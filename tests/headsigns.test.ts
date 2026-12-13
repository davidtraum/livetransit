import { describe, expect, it, vi } from 'vitest'

// trip id → what the trip details say; a missing id fails like a network error
const trips = new Map<string, { headsign: string | null; stops: { name: string }[] }>()
const requested: string[] = []
const waiting: (() => void)[] = []
let hold = false

vi.mock('../app/src/lib/api', () => ({
  fetchTrip: async (id: string) => {
    requested.push(id)
    if (hold) await new Promise<void>((resolve) => waiting.push(resolve))
    const trip = trips.get(id)
    if (!trip) throw new Error('offline')
    return trip
  },
}))

const { useHeadsigns } = await import('../app/src/composables/useHeadsigns')

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('destinations of listed vehicles', () => {
  it('takes the headsign, else the last stop, and marks failures as unknown', async () => {
    trips.set('a', { headsign: 'Frankfurt Hbf', stops: [{ name: 'X' }, { name: 'Y' }] })
    trips.set('b', { headsign: null, stops: [{ name: 'Start' }, { name: 'Endstation' }] })
    const list = useHeadsigns()
    list.want(['a', 'b', 'c'])
    expect(list.headsign('a')).toBeUndefined()
    await settle()
    expect(list.headsign('a')).toBe('Frankfurt Hbf')
    expect(list.headsign('b')).toBe('Endstation')
    expect(list.headsign('c')).toBeNull()
    list.want([])
  })

  it('loads each trip once per session, also across lists', async () => {
    trips.set('d', { headsign: 'Dortmund', stops: [] })
    requested.length = 0
    const search = useHeadsigns()
    const nearby = useHeadsigns()
    search.want(['a', 'd'])
    nearby.want(['d'])
    await settle()
    expect(requested).toEqual(['d'])
    expect(nearby.headsign('d')).toBe('Dortmund')
    search.want([])
    nearby.want([])
  })

  it('loads a few at a time and stops once the list is gone', async () => {
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) trips.set(id, { headsign: id, stops: [] })
    requested.length = 0
    hold = true
    const list = useHeadsigns()
    list.want(['p1', 'p2', 'p3', 'p4', 'p5', 'p6'])
    await settle()
    expect(requested).toEqual(['p1', 'p2', 'p3', 'p4'])

    // list closed: the running requests finish, nothing new starts
    list.want([])
    hold = false
    for (const resolve of waiting.splice(0)) resolve()
    await settle()
    expect(requested).toEqual(['p1', 'p2', 'p3', 'p4'])
    expect(list.headsign('p1')).toBe('p1')
    expect(list.headsign('p5')).toBeUndefined()
  })
})
