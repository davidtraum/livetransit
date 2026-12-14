import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlanQuery } from '../app/src/lib/api'

// Capacitor Preferences, as the app's storage helper sees it
const stored = new Map<string, unknown>()
vi.mock('../app/src/lib/storage', () => ({
  loadJson: async (key: string, fallback: unknown) => (stored.has(key) ? stored.get(key) : fallback),
  saveJson: (key: string, value: unknown) => void stored.set(key, value),
}))

const queries: PlanQuery[] = []
vi.mock('../app/src/lib/api', async (original) => ({
  ...(await original<typeof import('../app/src/lib/api')>()),
  fetchPlan: async (q: PlanQuery) => {
    queries.push(q)
    return { journeys: [], earlier: null, later: 'LATER|1' }
  },
}))

vi.mock('../app/src/composables/useGeolocation', () => ({
  locate: async () => ({ lat: 50.11, lon: 8.68, accuracy: 10 }),
}))

const planner = await import('../app/src/composables/usePlanner')
const { addVia, canAddVia, fromPlace, page, planError, recentSearches, removeVia, repeatSearch, resultPlaces } = planner
const { search, searchedAt, searching, setViaStay, swapPlaces, toPlace, viaStops } = planner

const stop = (id: string) => ({ id, name: `Halt ${id}`, type: 'STOP' as const, lat: 50, lon: 8, area: null })

describe('via stops in the connection search', () => {
  beforeEach(() => {
    queries.length = 0
    fromPlace.value = stop('a')
    toPlace.value = stop('b')
    viaStops.value = []
    recentSearches.value = []
    planError.value = null
  })

  it('takes at most two, in the order they were added', () => {
    addVia(stop('v'))
    expect(canAddVia.value).toBe(true)
    addVia(stop('w'))
    expect(canAddVia.value).toBe(false)
    addVia(stop('x'))
    expect(viaStops.value.map((v) => v.place.id)).toEqual(['v', 'w'])
    removeVia(0)
    expect(viaStops.value.map((v) => v.place.id)).toEqual(['w'])
  })

  it('sends them with their stays and keeps them for paging', async () => {
    addVia(stop('v'))
    addVia(stop('w'))
    setViaStay(1, 30)
    await search()
    expect(planError.value).toBeNull()
    expect(queries[0]).toMatchObject({
      from: 'a',
      to: 'b',
      via: [
        { id: 'v', stay: 0 },
        { id: 'w', stay: 30 },
      ],
    })
    expect(resultPlaces.value?.via.map((v) => v.place.id)).toEqual(['v', 'w'])

    // changing the form afterwards does not change the pages of the search that was made
    removeVia(0)
    await page('later')
    expect(queries[1]).toMatchObject({ cursor: 'LATER|1', via: [{ id: 'v' }, { id: 'w' }] })
  })

  it('leaves them out of a search without via stops', async () => {
    await search()
    expect(queries[0].via).toBeUndefined()
  })

  it('turns the whole route around', () => {
    addVia(stop('v'))
    addVia(stop('w'))
    setViaStay(0, 15)
    swapPlaces()
    expect([fromPlace.value?.id, ...viaStops.value.map((v) => v.place.id), toPlace.value?.id]).toEqual(['b', 'w', 'v', 'a'])
    expect(viaStops.value.map((v) => v.stay)).toEqual([0, 15])
  })

  it('refuses the same stop twice in a row', async () => {
    addVia(stop('a'))
    await search()
    expect(queries).toHaveLength(0)
    expect(planError.value).toBeTruthy()
  })

  it('remembers searches with their via stops apart from the plain one and repeats them', async () => {
    await search()
    addVia(stop('v'))
    setViaStay(0, 20)
    await search()
    expect(recentSearches.value.map((s) => (s.via ?? []).map((v) => v.place.id))).toEqual([['v'], []])

    viaStops.value = []
    repeatSearch(recentSearches.value[0])
    expect(viaStops.value).toEqual([{ place: stop('v'), stay: 20 }])
    await vi.waitFor(() => expect(queries).toHaveLength(3))
    expect(queries[2].via).toEqual([{ id: 'v', stay: 20 }])
  })
})

describe('emptying start or destination', () => {
  beforeEach(() => {
    queries.length = 0
    fromPlace.value = stop('a')
    toPlace.value = stop('b')
    viaStops.value = []
    planError.value = null
  })

  it.each([
    ['start', () => (fromPlace.value = null)],
    ['destination', () => (toPlace.value = null)],
  ])('drops the results when the %s is cleared', async (_, clear) => {
    await search()
    expect(searchedAt.value).not.toBeNull()
    expect(resultPlaces.value).not.toBeNull()

    clear()
    expect(searchedAt.value).toBeNull()
    expect(resultPlaces.value).toBeNull()

    // nothing left to page through
    await page('later')
    expect(queries).toHaveLength(1)
  })

  it('drops a search that is still running', async () => {
    const running = search()
    toPlace.value = null
    expect(searching.value).toBe(false)
    await running
    expect(searchedAt.value).toBeNull()
    expect(resultPlaces.value).toBeNull()
  })

  it('drops an error of the search', async () => {
    toPlace.value = stop('a')
    await search()
    expect(planError.value).toBeTruthy()
    fromPlace.value = null
    expect(planError.value).toBeNull()
  })

  it('keeps the results while both are set', async () => {
    await search()
    fromPlace.value = stop('c')
    expect(resultPlaces.value).not.toBeNull()
  })
})
