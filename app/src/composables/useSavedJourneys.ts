import type { Journey } from '@shared/types'
import { ref } from 'vue'
import { serverNow } from '@/lib/clock'
import { loadJson, saveJson } from '@/lib/storage'

/**
 * Connections the user marked in the planner ("Verbindung merken"). They stay
 * until a day after their arrival, then they disappear on their own.
 */

export type SavedJourney = {
  key: string
  journey: Journey
  /** names for walks from/to the searched address or position */
  fromLabel: string
  toLabel: string
  /** names of the via stops the search asked for */
  via: string[]
  /** server time when it was saved */
  savedAt: number
}

const SAVED_KEY = 'livetransit.planner.saved'
/** how long a connection stays after its arrival */
export const SAVED_KEEP_SECONDS = 24 * 60 * 60

/** Stable while delays change: planned times and the trips ridden. */
export const savedKey = (j: Journey) =>
  `${j.scheduledDep}|${j.scheduledArr}|${j.legs.map((l) => (l.kind === 'transit' ? l.tripId : 'walk')).join(',')}`

/** The later of planned and expected arrival. */
const arrival = (j: Journey) => Math.max(j.arr, j.scheduledArr)

export const expiresAt = (s: SavedJourney) => arrival(s.journey) + SAVED_KEEP_SECONDS

/** Drops what arrived more than a day ago (and broken entries), sorted by departure. */
export function pruneSaved(list: readonly SavedJourney[], now: number): SavedJourney[] {
  return list
    .filter((s) => !!s?.journey && Array.isArray(s.journey.legs) && expiresAt(s) > now)
    .sort((a, b) => a.journey.scheduledDep - b.journey.scheduledDep)
}

export const savedJourneys = ref<SavedJourney[]>([])

function store(list: SavedJourney[]) {
  savedJourneys.value = list
  saveJson(SAVED_KEY, list)
}

void loadJson<SavedJourney[]>(SAVED_KEY, []).then((list) => {
  if (savedJourneys.value.length) return // the user already saved something meanwhile
  const kept = pruneSaved(Array.isArray(list) ? list : [], serverNow())
  savedJourneys.value = kept
  if (kept.length !== list.length) saveJson(SAVED_KEY, kept)
})

/** Removes expired connections; call it now and then while the planner is open. */
export function dropExpiredSaved(now = serverNow()) {
  const kept = pruneSaved(savedJourneys.value, now)
  if (kept.length !== savedJourneys.value.length) store(kept)
}

export const isSaved = (j: Journey) => savedJourneys.value.some((s) => s.key === savedKey(j))

export function saveJourney(j: Journey, labels: { fromLabel: string; toLabel: string; via?: string[] }) {
  const key = savedKey(j)
  const entry: SavedJourney = { key, journey: j, fromLabel: labels.fromLabel, toLabel: labels.toLabel, via: labels.via ?? [], savedAt: serverNow() }
  store(pruneSaved([...savedJourneys.value.filter((s) => s.key !== key), entry], serverNow()))
}

export function forgetJourney(j: Journey) {
  const key = savedKey(j)
  store(savedJourneys.value.filter((s) => s.key !== key))
}

/** Saves a connection or, if it is saved already, forgets it. */
export function toggleSaved(j: Journey, labels: { fromLabel: string; toLabel: string; via?: string[] }) {
  if (isSaved(j)) forgetJourney(j)
  else saveJourney(j, labels)
}

/** Newer data for saved connections that show up in fresh search results (delays, tracks). */
export function refreshSaved(fresh: readonly Journey[]) {
  if (!savedJourneys.value.length) return
  const byKey = new Map(fresh.map((j) => [savedKey(j), j]))
  let changed = false
  const list = savedJourneys.value.map((s) => {
    const j = byKey.get(s.key)
    if (!j || j === s.journey) return s
    changed = true
    return { ...s, journey: j }
  })
  if (changed) store(pruneSaved(list, serverNow()))
}
