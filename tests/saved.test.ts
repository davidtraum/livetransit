import type { Journey } from '@shared/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const stored = new Map<string, unknown>()
vi.mock('../app/src/lib/storage', () => ({
  loadJson: async (key: string, fallback: unknown) => (stored.has(key) ? stored.get(key) : fallback),
  saveJson: (key: string, value: unknown) => void stored.set(key, value),
}))

const saved = await import('../app/src/composables/useSavedJourneys')
const { SAVED_KEEP_SECONDS, dropExpiredSaved, isSaved, pruneSaved, refreshSaved, savedJourneys, toggleSaved } = saved

const now = Math.floor(Date.now() / 1000)

function journey(dep: number, arr: number, delay = 0): Journey {
  return {
    dep: dep + delay,
    arr: arr + delay,
    scheduledDep: dep,
    scheduledArr: arr,
    transfers: 0,
    legs: [{ kind: 'walk', dep: dep + delay, arr: arr + delay, distance: 100, from: null, to: null }],
  } as unknown as Journey
}

const labels = { fromLabel: 'A', toLabel: 'B' }

describe('saved connections', () => {
  beforeEach(() => {
    savedJourneys.value = []
    stored.clear()
  })

  it('saves and forgets a connection with the same button', () => {
    const j = journey(now + 600, now + 1800)
    toggleSaved(j, labels)
    expect(isSaved(j)).toBe(true)
    expect(stored.get('livetransit.planner.saved')).toHaveLength(1)
    toggleSaved(j, labels)
    expect(isSaved(j)).toBe(false)
    expect(savedJourneys.value).toHaveLength(0)
  })

  it('recognizes a saved connection when it is late now', () => {
    toggleSaved(journey(now + 600, now + 1800), labels)
    expect(isSaved(journey(now + 600, now + 1800, 300))).toBe(true)
  })

  it('stays until 24 hours after arrival, counting delays', () => {
    const arr = now - 3600
    const j = journey(arr - 1800, arr, 600)
    const entry = { key: 'k', journey: j, ...labels, via: [], savedAt: arr - 7200 }
    expect(pruneSaved([entry], arr + 600 + SAVED_KEEP_SECONDS - 1)).toHaveLength(1)
    expect(pruneSaved([entry], arr + 600 + SAVED_KEEP_SECONDS)).toHaveLength(0)
  })

  it('drops expired connections and keeps the rest in departure order', () => {
    toggleSaved(journey(now + 7200, now + 9000), labels)
    toggleSaved(journey(now + 600, now + 1800), labels)
    toggleSaved(journey(now - SAVED_KEEP_SECONDS - 7200, now - SAVED_KEEP_SECONDS - 3600), labels)
    expect(savedJourneys.value.map((s) => s.journey.scheduledDep)).toEqual([now + 600, now + 7200])
    dropExpiredSaved(now + 1800 + SAVED_KEEP_SECONDS)
    expect(savedJourneys.value.map((s) => s.journey.scheduledDep)).toEqual([now + 7200])
  })

  it('takes new delays from fresh search results', () => {
    toggleSaved(journey(now + 600, now + 1800), labels)
    refreshSaved([journey(now + 600, now + 1800, 240)])
    expect(savedJourneys.value[0].journey.arr).toBe(now + 1800 + 240)
  })
})
