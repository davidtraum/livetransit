import type { Journey, JourneyTransitLeg, SavedJourney, SavedSearch, SavedSearchPlace, SavedState } from '@shared/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanJourney, cleanSavedState, EMPTY_SAVED, mergeSaved, SAVED, savedKey, savedSearchKey } from '../shared/saved'
import { AccountStore, type AccountStorage } from '../worker/src/account'

/** The account on the server behind POST /api/me/saved, and the connection to it, for one test. */
type Net = { server: AccountStore; online: boolean; requests: number; fail: Error | null }
let net: Net

function memoryStorage(): AccountStorage {
  const data = new Map<string, unknown>()
  return {
    get: async <T>(k: string) => structuredClone(data.get(k)) as T | undefined,
    put: async (k: string, v: unknown) => void data.set(k, structuredClone(v)),
    delete: async (k: string) => data.delete(k),
    deleteAll: async () => data.clear(),
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const STORAGE_KEY = 'livetransit.planner.saved'

/**
 * One device: a fresh copy of the app modules with its own storage (holding
 * `stored`) and sign-in, signed out at first. It talks to the server of the
 * test it was made in, also when one of its timers fires later.
 */
async function device(stored?: unknown) {
  const n = net
  const storage = new Map<string, string>()
  if (stored !== undefined) storage.set(STORAGE_KEY, JSON.stringify(stored))
  const { ref } = await import('vue')
  const signedIn = ref(false)
  const checkSession = vi.fn(() => false)

  vi.resetModules()
  vi.doMock('../app/src/lib/storage', () => ({
    // as JSON, like Capacitor Preferences
    loadJson: async (key: string, fallback: unknown) => (storage.has(key) ? JSON.parse(storage.get(key)!) : fallback),
    saveJson: (key: string, value: unknown) => void storage.set(key, JSON.stringify(value)),
  }))
  vi.doMock('../app/src/composables/useAccount', () => ({ signedIn, checkSession }))
  vi.doMock('../app/src/lib/api', () => ({
    syncSavedJourneys: async (state: SavedState) => {
      if (!n.online) throw new TypeError('Failed to fetch')
      n.requests++
      if (n.fail) {
        const e = n.fail
        n.fail = null
        throw e
      }
      // over the wire as JSON, through the same check as the worker
      const theirs = cleanSavedState(JSON.parse(JSON.stringify(state)))!
      return JSON.parse(JSON.stringify(await n.server.syncSaved(theirs, Date.now() / 1000)))
    },
  }))
  const saved = await import('../app/src/composables/useSavedJourneys')
  await tick() // reads the storage
  return {
    ...saved,
    checkSession,
    stored: () => JSON.parse(storage.get(STORAGE_KEY) ?? 'null') as unknown,
    keys: () => saved.savedJourneys.value.map((s) => s.journey.scheduledDep),
    routes: () => saved.savedSearches.value.map((s) => s.key),
    signIn: async () => {
      signedIn.value = true
      await saved.syncSaved()
    },
    signOut: () => void (signedIn.value = false),
  }
}

const now = Math.floor(Date.now() / 1000)

function journey(dep: number, arr: number, delay = 0): Journey {
  return {
    dep: dep + delay,
    arr: arr + delay,
    scheduledDep: dep,
    scheduledArr: arr,
    transfers: 0,
    legs: [{ kind: 'walk', from: null, to: null, dep: dep + delay, arr: arr + delay, distance: 100 }],
  }
}

const labels = { fromLabel: 'A', toLabel: 'B' }

beforeEach(() => {
  net = { server: new AccountStore(memoryStorage(), 'a'.repeat(64)), online: true, requests: 0, fail: null }
})

afterEach(() => {
  vi.useRealTimers()
})

describe('saved connections on one device', () => {
  it('saves and forgets a connection with the same button', async () => {
    const d = await device()
    const j = journey(now + 600, now + 1800)
    d.toggleSaved(j, labels)
    expect(d.isSaved(j)).toBe(true)
    expect((d.stored() as SavedState).saved).toHaveLength(1)
    d.toggleSaved(j, labels)
    expect(d.isSaved(j)).toBe(false)
    expect(d.savedJourneys.value).toHaveLength(0)
  })

  it('recognizes a saved connection when it is late now', async () => {
    const d = await device()
    d.toggleSaved(journey(now + 600, now + 1800), labels)
    expect(d.isSaved(journey(now + 600, now + 1800, 300))).toBe(true)
  })

  it('stays until 24 hours after arrival, counting delays', async () => {
    const d = await device()
    const arr = now - 3600
    const j = journey(arr - 1800, arr, 600)
    const entry: SavedJourney = { key: 'k', journey: j, ...labels, via: [], savedAt: arr - 7200, updatedAt: arr - 7200 }
    expect(d.pruneSaved([entry], arr + 600 + d.SAVED_KEEP_SECONDS - 1)).toHaveLength(1)
    expect(d.pruneSaved([entry], arr + 600 + d.SAVED_KEEP_SECONDS)).toHaveLength(0)
  })

  it('drops expired connections and keeps the rest in departure order', async () => {
    const d = await device()
    d.toggleSaved(journey(now + 7200, now + 9000), labels)
    d.toggleSaved(journey(now + 600, now + 1800), labels)
    d.toggleSaved(journey(now - SAVED.keepSeconds - 7200, now - SAVED.keepSeconds - 3600), labels)
    expect(d.keys()).toEqual([now + 600, now + 7200])
    d.dropExpiredSaved(now + 1800 + SAVED.keepSeconds)
    expect(d.keys()).toEqual([now + 7200])
  })

  it('takes new delays from fresh search results', async () => {
    const d = await device()
    d.toggleSaved(journey(now + 600, now + 1800), labels)
    d.refreshSaved([journey(now + 600, now + 1800, 240)])
    expect(d.savedJourneys.value[0].journey.arr).toBe(now + 1800 + 240)
  })

  it('still reads the plain list stored before there was sync', async () => {
    const old = { key: 'x', journey: journey(now + 600, now + 1800), ...labels, via: [], savedAt: now - 60 }
    const d = await device([old])
    expect(d.keys()).toEqual([now + 600])
    expect(d.savedJourneys.value[0]).toMatchObject({ key: savedKey(old.journey), updatedAt: now - 60 })
    expect(d.stored()).toMatchObject({ saved: [{ savedAt: now - 60 }], removed: [] })
  })

  it('keeps everything on the device while signed out', async () => {
    const d = await device()
    d.toggleSaved(journey(now + 600, now + 1800), labels)
    await d.syncSaved()
    expect(net.requests).toBe(0)
  })
})

describe('saved connections across the devices of an account', () => {
  it('shows a connection saved on one device on the others', async () => {
    const phone = await device()
    const laptop = await device()
    await phone.signIn()
    await laptop.signIn()
    phone.toggleSaved(journey(now + 600, now + 1800), labels)
    await phone.syncSaved()
    await laptop.syncSaved()
    expect(laptop.keys()).toEqual([now + 600])
    expect(laptop.savedJourneys.value[0]).toMatchObject(labels)
  })

  it('takes the connections saved before signing in to the account', async () => {
    const phone = await device()
    phone.toggleSaved(journey(now + 600, now + 1800), labels)
    const laptop = await device()
    laptop.toggleSaved(journey(now + 3600, now + 5400), labels)
    await phone.signIn()
    await laptop.signIn()
    await phone.syncSaved()
    expect(phone.keys()).toEqual([now + 600, now + 3600])
    expect(laptop.keys()).toEqual([now + 600, now + 3600])
  })

  it('removes a connection everywhere, also on a device that was offline meanwhile', async () => {
    const phone = await device()
    const laptop = await device()
    await phone.signIn()
    await laptop.signIn()
    const j = journey(now + 600, now + 1800)
    laptop.toggleSaved(j, labels)
    await laptop.syncSaved()
    await phone.syncSaved()
    expect(phone.isSaved(j)).toBe(true)

    net.online = false
    phone.toggleSaved(j, labels) // removed on the phone without a connection
    laptop.toggleSaved(journey(now + 7200, now + 9000), labels)
    await phone.syncSaved()
    await laptop.syncSaved()
    net.online = true
    await laptop.syncSaved()
    expect(laptop.isSaved(j)).toBe(true) // the phone could not tell yet
    await phone.syncSaved()
    await laptop.syncSaved()
    expect(phone.keys()).toEqual([now + 7200])
    expect(laptop.keys()).toEqual([now + 7200])
  })

  it('lets the later of saving and removing win', async () => {
    const phone = await device()
    const laptop = await device()
    await phone.signIn()
    await laptop.signIn()
    const j = journey(now + 600, now + 1800)
    phone.toggleSaved(j, labels)
    await phone.syncSaved()
    await laptop.syncSaved()
    laptop.toggleSaved(j, labels) // removed …
    await laptop.syncSaved()
    phone.toggleSaved(j, labels) // … the phone still shows it and forgets it as well …
    phone.toggleSaved(j, labels) // … then saves it again
    await phone.syncSaved()
    await laptop.syncSaved()
    expect(phone.isSaved(j)).toBe(true)
    expect(laptop.isSaved(j)).toBe(true)
  })

  it('saves again right after removing, also within the same moment', async () => {
    const phone = await device()
    await phone.signIn()
    const j = journey(now + 600, now + 1800)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now * 1000))
    phone.toggleSaved(j, labels)
    await phone.syncSaved()
    phone.toggleSaved(j, labels)
    await phone.syncSaved()
    phone.toggleSaved(j, labels)
    await phone.syncSaved()
    expect(phone.isSaved(j)).toBe(true)
  })

  it('brings newer delays to the other devices, without bringing back what was removed', async () => {
    const phone = await device()
    const laptop = await device()
    await phone.signIn()
    await laptop.signIn()
    const j = journey(now + 600, now + 1800)
    const other = journey(now + 3600, now + 5400)
    phone.toggleSaved(j, labels)
    phone.toggleSaved(other, labels)
    await phone.syncSaved()
    await laptop.syncSaved()

    laptop.toggleSaved(other, labels)
    await laptop.syncSaved()
    // the phone (not synced since) searches and sees delays for both
    phone.refreshSaved([journey(now + 600, now + 1800, 300), journey(now + 3600, now + 5400, 120)])
    await phone.syncSaved()
    await laptop.syncSaved()
    expect(laptop.keys()).toEqual([now + 600])
    expect(laptop.savedJourneys.value[0].journey.arr).toBe(now + 1800 + 300)
    expect(phone.keys()).toEqual([now + 600])
  })

  it('sends a change by itself shortly after it was made', async () => {
    const phone = await device()
    const laptop = await device()
    await phone.signIn()
    await laptop.signIn()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    phone.toggleSaved(journey(now + 600, now + 1800), labels)
    phone.toggleSaved(journey(now + 3600, now + 5400), labels)
    const before = net.requests
    await vi.advanceTimersByTimeAsync(2000)
    expect(net.requests).toBe(before + 1) // both changes in one go
    vi.useRealTimers()
    await laptop.syncSaved()
    expect(laptop.keys()).toEqual([now + 600, now + 3600])
  })

  it('stops syncing when signed out and keeps the list on the device', async () => {
    const phone = await device()
    await phone.signIn()
    phone.toggleSaved(journey(now + 600, now + 1800), labels)
    await phone.syncSaved()
    phone.signOut()
    const before = net.requests
    phone.toggleSaved(journey(now + 3600, now + 5400), labels)
    await phone.syncSaved()
    expect(net.requests).toBe(before)
    expect(phone.keys()).toEqual([now + 600, now + 3600])
  })

  it('lets the account check the session when the server turns the request down', async () => {
    const phone = await device()
    await phone.signIn()
    const unauthorized = Object.assign(new Error('unauthorized'), { status: 401 })
    net.fail = unauthorized
    await phone.syncSaved()
    expect(phone.checkSession).toHaveBeenCalledWith(unauthorized)
  })
})

describe('merging and checking saved connections', () => {
  const ride = (dep: number, arr: number, delay = 0): Journey => {
    const leg: JourneyTransitLeg = {
      kind: 'transit',
      tripId: '20261214_08:12_de-DELFI_123456',
      line: 'RE 1',
      mode: 'regional',
      headsign: 'Aachen Hbf',
      operator: 'National Express',
      realtime: true,
      cancelled: false,
      from: { name: 'Düsseldorf Hbf', time: dep + delay, scheduled: dep, track: '16', trackChanged: false, cancelled: false },
      to: { name: 'Köln Hbf', time: arr + delay, scheduled: arr, track: '5 D-G', trackChanged: true, cancelled: false },
      intermediate: [{ name: 'Düsseldorf Flughafen', time: dep + 600, scheduled: dep + 600, track: null, trackChanged: false, cancelled: false }],
      runStart: dep - 3600,
      runEnd: arr + 3600,
    }
    return {
      dep: dep - 300 + delay,
      arr: arr + delay,
      scheduledDep: dep - 300,
      scheduledArr: arr,
      transfers: 0,
      legs: [{ kind: 'walk', from: null, to: 'Düsseldorf Hbf', dep: dep - 300, arr: dep, distance: 350 }, leg],
    }
  }
  const entry = (j: Journey, savedAt: number, over: Partial<SavedJourney> = {}): SavedJourney => ({
    key: savedKey(j),
    journey: j,
    fromLabel: 'Zuhause',
    toLabel: 'Köln Hbf',
    via: [],
    savedAt,
    updatedAt: savedAt,
    ...over,
  })

  it('keeps every field of a journey as it is', () => {
    const j = ride(now + 600, now + 2400, 120)
    expect(cleanJourney(JSON.parse(JSON.stringify(j)))).toEqual(j)
    const state: SavedState = { ...EMPTY_SAVED, saved: [entry(j, now)], removed: [{ key: 'gone', removedAt: now, until: now + 3600 }] }
    expect(cleanSavedState(JSON.parse(JSON.stringify(state)))).toEqual(state)
  })

  it('keeps the stop ids of a ride where it has them', () => {
    const j = ride(now + 600, now + 2400)
    const leg = j.legs[1] as JourneyTransitLeg
    const withIds: Journey = { ...j, legs: [j.legs[0], { ...leg, from: { ...leg.from, id: 'de:05111:18235' }, to: { ...leg.to, id: null } }] }
    const cleaned = cleanJourney(JSON.parse(JSON.stringify(withIds)))!
    const ride1 = cleaned.legs[1] as JourneyTransitLeg
    expect(ride1.from.id).toBe('de:05111:18235')
    // none known: left out, as in data from before
    expect(ride1.to).not.toHaveProperty('id')
  })

  it('leaves out what is broken, and works the key out itself', () => {
    const j = ride(now + 600, now + 2400)
    const broken = [
      null,
      { ...entry(j, now), journey: { ...j, legs: [] } },
      { ...entry(j, now), journey: { ...j, legs: [{ ...j.legs[1], mode: 'spaceship' }] } },
      { ...entry(j, now), savedAt: 'yesterday' },
      { ...entry(j, now), fromLabel: 'x'.repeat(5000) },
    ]
    const cleaned = cleanSavedState({ saved: [...broken, { ...entry(j, now), key: 'made-up', extra: 'field' }], removed: [{ key: 1 }] })
    expect(cleaned).toEqual({ ...EMPTY_SAVED, saved: [entry(j, now)] })
    expect(cleanSavedState({ saved: 'all' })).toBeNull()
    expect(cleanSavedState('nonsense')).toBeNull()
  })

  it('gives the same result whatever the order of merging', () => {
    const a = ride(now + 600, now + 2400)
    const b = ride(now + 3600, now + 5400)
    const phone: SavedState = {
      ...EMPTY_SAVED,
      saved: [entry(a, now - 50), entry(b, now - 40, { journey: ride(now + 3600, now + 5400, 180), updatedAt: now - 5 })],
      removed: [],
    }
    const laptop: SavedState = { ...EMPTY_SAVED, saved: [entry(b, now - 40)], removed: [{ key: savedKey(a), removedAt: now - 10, until: now + 9999 }] }
    const one = mergeSaved(phone, laptop, now)
    expect(mergeSaved(laptop, phone, now)).toEqual(one)
    expect(mergeSaved(one, phone, now)).toEqual(one)
    expect(one.saved.map((s) => s.journey.arr)).toEqual([now + 5400 + 180])
    expect(one.removed.map((r) => r.key)).toEqual([savedKey(a)])
  })

  it('keeps at most the connections saved last, and forgets old removals', () => {
    const many = Array.from({ length: SAVED.maxSaved + 5 }, (_, i) => entry(ride(now + 600 + i * 60, now + 2400 + i * 60), now - 1000 + i))
    const merged = mergeSaved({ ...EMPTY_SAVED, saved: many, removed: [{ key: 'old', removedAt: now - 99999, until: now - 1 }] }, EMPTY_SAVED, now)
    expect(merged.saved).toHaveLength(SAVED.maxSaved)
    expect(merged.saved[0].savedAt).toBe(now - 1000 + 5)
    expect(merged.removed).toEqual([])
  })
})

/* ---- saved searches ---- */

const stop = (id: string): SavedSearchPlace => ({ id, name: `Halt ${id}`, type: 'STOP', lat: 50.1, lon: 8.6, area: 'Frankfurt' })
const route = (from: string, to: string, via: [string, number][] = []) => ({
  from: stop(from),
  to: stop(to),
  via: via.map(([id, stay]) => ({ place: stop(id), stay })),
})

describe('saved searches on one device', () => {
  it('saves and forgets a search with the same button', async () => {
    const d = await device()
    const r = route('a', 'b')
    expect(d.toggleSavedSearch(r)).toBe(true)
    expect(d.isSearchSaved(r)).toBe(true)
    expect((d.stored() as SavedState).searches).toMatchObject([{ key: 'a>b', from: { id: 'a' }, to: { id: 'b' } }])
    expect(d.toggleSavedSearch(r)).toBe(false)
    expect(d.isSearchSaved(r)).toBe(false)
    expect(d.savedSearches.value).toEqual([])
  })

  it('keeps them in the order they were saved, next to the saved connections', async () => {
    const d = await device()
    d.saveSearch(route('a', 'b'))
    d.toggleSaved(journey(now + 600, now + 1800), labels)
    d.saveSearch(route('c', 'd', [['v', 0]]))
    d.saveSearch(route('b', 'a'))
    expect(d.routes()).toEqual(['a>b', 'c>v>d', 'b>a'])
    expect(d.keys()).toEqual([now + 600])
    d.forgetSavedSearch(route('c', 'd', [['v', 0]]))
    d.toggleSaved(journey(now + 600, now + 1800), labels)
    expect(d.routes()).toEqual(['a>b', 'b>a'])
    // the connections expire, the searches stay
    d.toggleSaved(journey(now + 600, now + 1800), labels)
    d.dropExpiredSaved(now + 1800 + SAVED.keepSeconds)
    expect(d.keys()).toEqual([])
    expect(d.routes()).toEqual(['a>b', 'b>a'])
  })

  it('counts the same route with other stays as not saved, and saving it takes the new stays', async () => {
    const d = await device()
    d.saveSearch(route('a', 'b', [['v', 10]]))
    const other = route('a', 'b', [['v', 30]])
    expect(d.isSearchSaved(other)).toBe(false)
    expect(d.toggleSavedSearch(other)).toBe(true)
    expect(d.savedSearches.value).toHaveLength(1)
    expect(d.savedSearches.value[0].via[0].stay).toBe(30)
  })

  it('keeps the own position without coordinates', async () => {
    const d = await device()
    const mine: SavedSearchPlace = { id: 'mine', name: 'Mein Standort', type: 'PLACE', lat: 50.123, lon: 8.456, area: null, mine: true }
    d.saveSearch({ from: mine, to: stop('b') })
    expect(d.savedSearches.value[0].from).toEqual({ ...mine, lat: 0, lon: 0 })
    expect(d.isSearchSaved({ from: { ...mine, lat: 51, lon: 7 }, to: stop('b'), via: [] })).toBe(true)
  })

  it('still reads what was stored before there were saved searches', async () => {
    const old = { key: 'x', journey: journey(now + 600, now + 1800), ...labels, via: [], savedAt: now - 60, updatedAt: now - 60 }
    const d = await device({ saved: [old], removed: [] })
    expect(d.keys()).toEqual([now + 600])
    expect(d.savedSearches.value).toEqual([])
    d.saveSearch(route('a', 'b'))
    expect(d.stored()).toMatchObject({ saved: [{ savedAt: now - 60 }], searches: [{ key: 'a>b' }] })
  })
})

describe('saved searches across the devices of an account', () => {
  it('shows a search saved on one device on the others, and removes it everywhere', async () => {
    const phone = await device()
    const laptop = await device()
    await phone.signIn()
    await laptop.signIn()
    phone.saveSearch(route('a', 'b', [['v', 15]]))
    await phone.syncSaved()
    await laptop.syncSaved()
    expect(laptop.routes()).toEqual(['a>v>b'])
    expect(laptop.isSearchSaved(route('a', 'b', [['v', 15]]))).toBe(true)

    // saving a connection on the laptop leaves the searches alone
    laptop.toggleSaved(journey(now + 600, now + 1800), labels)
    await laptop.syncSaved()
    await phone.syncSaved()
    expect(phone.routes()).toEqual(['a>v>b'])
    expect(phone.keys()).toEqual([now + 600])

    laptop.forgetSavedSearch(route('a', 'b', [['v', 15]]))
    await laptop.syncSaved()
    await phone.syncSaved()
    expect(phone.routes()).toEqual([])
    expect(phone.keys()).toEqual([now + 600])
  })

  it('takes the searches saved before signing in to the account', async () => {
    const phone = await device()
    phone.saveSearch(route('a', 'b'))
    const laptop = await device()
    laptop.saveSearch(route('c', 'd'))
    await phone.signIn()
    await laptop.signIn()
    await phone.syncSaved()
    expect(phone.routes()).toEqual(['a>b', 'c>d'])
    expect(laptop.routes()).toEqual(['a>b', 'c>d'])
  })

  it('lets the later of saving and removing win', async () => {
    const phone = await device()
    const laptop = await device()
    await phone.signIn()
    await laptop.signIn()
    const r = route('a', 'b')
    phone.saveSearch(r)
    await phone.syncSaved()
    await laptop.syncSaved()
    laptop.forgetSavedSearch(r)
    await laptop.syncSaved()
    phone.forgetSavedSearch(r)
    phone.saveSearch(r) // saved again after the removal
    await phone.syncSaved()
    await laptop.syncSaved()
    expect(phone.isSearchSaved(r)).toBe(true)
    expect(laptop.isSearchSaved(r)).toBe(true)
  })
})

describe('merging and checking saved searches', () => {
  const saved = (r: ReturnType<typeof route>, savedAt: number): SavedSearch => ({ key: savedSearchKey(r), ...r, savedAt })

  it('keeps every field of a search as it is', () => {
    const state: SavedState = {
      ...EMPTY_SAVED,
      searches: [saved(route('a', 'b', [['v', 10], ['w', 0]]), now)],
      removedSearches: [{ key: 'c>d', removedAt: now, until: now + 3600 }],
    }
    expect(cleanSavedState(JSON.parse(JSON.stringify(state)))).toEqual(state)
  })

  it('leaves out what is broken, and works the key out itself', () => {
    const good = saved(route('a', 'b'), now)
    const broken = [
      null,
      { ...good, from: { ...good.from, type: 'CITY' } },
      { ...good, to: { ...good.to, lat: 'north' } },
      { ...route('a', 'b', [['v', 0], ['w', 0], ['x', 0]]), savedAt: now },
      { ...route('a', 'b', [['v', -5]]), savedAt: now },
      { ...good, savedAt: 'yesterday' },
      { ...good, from: { ...good.from, name: 'x'.repeat(5000) } },
    ]
    const mine = { id: 'mine', name: 'My location', type: 'PLACE', lat: 50.1, lon: 8.6, area: 'Here', mine: true }
    const cleaned = cleanSavedState({
      saved: [],
      removed: [],
      searches: [...broken, { ...good, key: 'made-up', extra: 'field' }, { ...route('c', 'd'), from: mine, savedAt: now }],
      removedSearches: [{ key: 1 }],
    })
    expect(cleaned?.searches).toEqual([
      good,
      { key: 'mine>d', from: { ...mine, lat: 0, lon: 0, area: null }, to: stop('d'), via: [], savedAt: now },
    ])
    expect(cleaned?.removedSearches).toEqual([])
    expect(cleanSavedState({ saved: [], removed: [], searches: 'all' })).toBeNull()
  })

  it('gives the same result whatever the order of merging', () => {
    const phone: SavedState = {
      ...EMPTY_SAVED,
      searches: [saved(route('a', 'b'), now - 50), saved(route('c', 'd', [['v', 10]]), now - 40)],
    }
    const laptop: SavedState = {
      ...EMPTY_SAVED,
      searches: [saved(route('c', 'd', [['v', 30]]), now - 20), saved(route('e', 'f'), now - 40)],
      removedSearches: [{ key: 'a>b', removedAt: now - 10, until: now + 9999 }],
    }
    const one = mergeSaved(phone, laptop, now)
    expect(mergeSaved(laptop, phone, now)).toEqual(one)
    expect(mergeSaved(one, phone, now)).toEqual(one)
    expect(one.searches.map((s) => [s.key, s.via[0]?.stay])).toEqual([
      ['e>f', undefined],
      ['c>v>d', 30],
    ])
    expect(one.removedSearches.map((r) => r.key)).toEqual(['a>b'])
  })

  it('reads a state without searches, as the account stored it before', () => {
    const ours = { saved: [], removed: [] } as unknown as SavedState
    const merged = mergeSaved(ours, { ...EMPTY_SAVED, searches: [saved(route('a', 'b'), now)] }, now)
    expect(merged.searches.map((s) => s.key)).toEqual(['a>b'])
  })

  it('keeps at most the searches saved last, and forgets old removals', () => {
    const many = Array.from({ length: SAVED.maxSearches + 5 }, (_, i) => saved(route(`s${i}`, 'z'), now - 1000 + i))
    const merged = mergeSaved(
      { ...EMPTY_SAVED, searches: many, removedSearches: [{ key: 'old', removedAt: now - 99999, until: now - 1 }] },
      EMPTY_SAVED,
      now,
    )
    expect(merged.searches).toHaveLength(SAVED.maxSearches)
    expect(merged.searches[0].savedAt).toBe(now - 1000 + 5)
    expect(merged.removedSearches).toEqual([])
  })
})
