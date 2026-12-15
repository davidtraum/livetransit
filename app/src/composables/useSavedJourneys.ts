import {
  cleanJourney,
  cleanSavedState,
  EMPTY_SAVED,
  mergeSaved,
  removalUntil,
  SAVED,
  savedExpiresAt,
  savedKey,
  savedSearchKey,
  savedSearchPlace,
  searchRemovalUntil,
} from '@shared/saved'
import type { Journey, SavedJourney, SavedRemoval, SavedSearch, SavedSearchPlace, SavedState } from '@shared/types'
import { ref, watch } from 'vue'
import { syncSavedJourneys } from '@/lib/api'
import { serverNow } from '@/lib/clock'
import { loadJson, saveJson } from '@/lib/storage'
import { checkSession, signedIn } from './useAccount'

/**
 * Connections the user marked in the planner ("Verbindung merken"). They stay
 * until a day after their arrival, then they disappear on their own. Next to
 * them, whole searches the user saved (start, via stops, destination), which
 * stay until removed. Signed in, the account keeps both too: every device
 * shows the same lists (see shared/saved.ts for how two states are merged).
 */

export type { SavedJourney, SavedSearch }
export { savedKey, savedSearchKey }
export const SAVED_KEEP_SECONDS = SAVED.keepSeconds
export const expiresAt = savedExpiresAt

const SAVED_KEY = 'livetransit.planner.saved'
/** a change waits this long for more changes before it goes to the account */
const SYNC_DELAY_MS = 800

/** Drops what arrived more than a day ago, sorted by departure. */
export function pruneSaved(list: readonly SavedJourney[], now: number): SavedJourney[] {
  return mergeSaved({ ...EMPTY_SAVED, saved: [...list] }, EMPTY_SAVED, now).saved
}

export const savedJourneys = ref<SavedJourney[]>([])
/** connections removed lately: the sync takes them along, so the other devices drop them too */
let removed: SavedRemoval[] = []
/** saved searches, in the order they were saved */
export const savedSearches = ref<SavedSearch[]>([])
/** searches removed lately, for the other devices as well */
let removedSearches: SavedRemoval[] = []

const current = (): SavedState => ({ saved: savedJourneys.value, removed, searches: savedSearches.value, removedSearches })

/** Takes over a state (both the connections and the searches). */
function take(next: SavedState) {
  savedJourneys.value = next.saved
  removed = next.removed
  savedSearches.value = next.searches
  removedSearches = next.removedSearches
}

/** Takes over a state; `changed` = a change made here, for the account to learn. */
function store(next: SavedState, changed: boolean) {
  take(next)
  saveJson(SAVED_KEY, next)
  if (changed) scheduleSync()
}

/** What the device kept; merged with whatever happened before it was read. */
const loaded = loadJson<unknown>(SAVED_KEY, null).then((raw) => {
  // a plain list from before there was sync is read as well
  const merged = mergeSaved(cleanSavedState(raw) ?? EMPTY_SAVED, current(), serverNow())
  take(merged)
  if (JSON.stringify(merged) !== JSON.stringify(raw)) saveJson(SAVED_KEY, merged)
})

/** Removes expired connections; call it now and then while the planner is open. */
export function dropExpiredSaved(now = serverNow()) {
  const kept = mergeSaved(current(), EMPTY_SAVED, now)
  const dropped =
    kept.saved.length !== savedJourneys.value.length ||
    kept.removed.length !== removed.length ||
    kept.removedSearches.length !== removedSearches.length
  if (dropped) store(kept, false)
}

export const isSaved = (j: Journey) => savedJourneys.value.some((s) => s.key === savedKey(j))

export type SavedLabels = { fromLabel: string; toLabel: string; via?: string[] }

export function saveJourney(j: Journey, labels: SavedLabels) {
  const key = savedKey(j)
  const removal = removed.find((r) => r.key === key)
  // after a removal seen here, even if this device's clock is behind
  const at = Math.max(serverNow(), (removal?.removedAt ?? 0) + 0.001)
  const entry: SavedJourney = {
    key,
    // the shape the account hands back, so fresh data can be told from the same data
    journey: cleanJourney(j) ?? j,
    fromLabel: labels.fromLabel,
    toLabel: labels.toLabel,
    via: labels.via ?? [],
    savedAt: at,
    updatedAt: at,
  }
  store(
    mergeSaved(
      { ...current(), saved: [...savedJourneys.value.filter((s) => s.key !== key), entry], removed: removed.filter((r) => r !== removal) },
      EMPTY_SAVED,
      serverNow(),
    ),
    true,
  )
}

export function forgetJourney(j: Journey) {
  const key = savedKey(j)
  const entry = savedJourneys.value.find((s) => s.key === key)
  const removal: SavedRemoval = {
    key,
    // after the save it undoes, even if this device's clock is behind
    removedAt: Math.max(serverNow(), (entry?.savedAt ?? 0) + 0.001),
    until: removalUntil(entry?.journey ?? j),
  }
  store(
    mergeSaved({ ...current(), saved: savedJourneys.value.filter((s) => s.key !== key), removed: [...removed, removal] }, EMPTY_SAVED, serverNow()),
    true,
  )
}

/** Saves a connection or, if it is saved already, forgets it. */
export function toggleSaved(j: Journey, labels: SavedLabels) {
  if (isSaved(j)) forgetJourney(j)
  else saveJourney(j, labels)
}

/** Newer data for saved connections that show up in fresh search results (delays, tracks). */
export function refreshSaved(fresh: readonly Journey[]) {
  if (!savedJourneys.value.length) return
  const byKey = new Map(fresh.map((j) => [savedKey(j), j]))
  const now = serverNow()
  let changed = false
  const saved = savedJourneys.value.map((s) => {
    const found = byKey.get(s.key)
    const j = found && cleanJourney(found)
    if (!j || JSON.stringify(j) === JSON.stringify(s.journey)) return s
    changed = true
    return { ...s, journey: j, updatedAt: Math.max(now, s.updatedAt + 0.001) }
  })
  if (changed) store(mergeSaved({ ...current(), saved }, EMPTY_SAVED, now), true)
}

/* ---- saved searches ---- */

/** A search as the planner's form holds it: start, via stops with their stays, destination. */
export type SearchRoute = { from: SavedSearchPlace; to: SavedSearchPlace; via?: { place: SavedSearchPlace; stay: number }[] }

const savedSearchFor = (r: SearchRoute) => savedSearches.value.find((s) => s.key === savedSearchKey(r))

/** Saved just like this, with the same stays at the via stops. */
export function isSearchSaved(r: SearchRoute): boolean {
  const s = savedSearchFor(r)
  return !!s && s.via.every((v, i) => v.stay === r.via?.[i]?.stay)
}

/** Saves a search; the same route saved before takes the new stays. */
export function saveSearch(r: SearchRoute) {
  const key = savedSearchKey(r)
  const removal = removedSearches.find((x) => x.key === key)
  const latest = Math.max(0, ...savedSearches.value.map((s) => s.savedAt))
  // after a removal seen here and after every saved search (it goes to the end of the list),
  // even if this device's clock is behind
  const at = Math.max(serverNow(), (removal?.removedAt ?? 0) + 0.001, latest + 0.001)
  const entry: SavedSearch = {
    key,
    from: savedSearchPlace(r.from),
    to: savedSearchPlace(r.to),
    via: (r.via ?? []).map((v) => ({ place: savedSearchPlace(v.place), stay: v.stay })),
    savedAt: at,
  }
  store(
    mergeSaved(
      {
        ...current(),
        searches: [...savedSearches.value.filter((s) => s.key !== key), entry],
        removedSearches: removedSearches.filter((x) => x !== removal),
      },
      EMPTY_SAVED,
      serverNow(),
    ),
    true,
  )
}

export function forgetSavedSearch(r: SearchRoute) {
  const key = savedSearchKey(r)
  const entry = savedSearchFor(r)
  // after the save it undoes, even if this device's clock is behind
  const removedAt = Math.max(serverNow(), (entry?.savedAt ?? 0) + 0.001)
  const removal: SavedRemoval = { key, removedAt, until: searchRemovalUntil(removedAt) }
  store(
    mergeSaved(
      { ...current(), searches: savedSearches.value.filter((s) => s.key !== key), removedSearches: [...removedSearches, removal] },
      EMPTY_SAVED,
      serverNow(),
    ),
    true,
  )
}

/** Saves a search or, if it is saved just like this already, forgets it. Returns whether it is saved now. */
export function toggleSavedSearch(r: SearchRoute): boolean {
  if (isSearchSaved(r)) {
    forgetSavedSearch(r)
    return false
  }
  saveSearch(r)
  return true
}

/* ---- sync with the account ---- */

let timer: ReturnType<typeof setTimeout> | null = null
let syncing: Promise<void> | null = null
/** something changed while a sync was under way */
let again = false

function scheduleSync() {
  if (!signedIn.value) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void syncSaved()
  }, SYNC_DELAY_MS)
}

/**
 * Signed in: hands the account what this device knows and takes over the
 * merged list. Without a connection it tries again on the next occasion.
 */
export function syncSaved(): Promise<void> {
  if (!signedIn.value) return Promise.resolve()
  if (syncing) {
    again = true
    return syncing
  }
  syncing = exchange().finally(() => {
    syncing = null
    if (again) {
      again = false
      void syncSaved()
    }
  })
  return syncing
}

async function exchange() {
  await loaded
  let theirs: SavedState | null
  try {
    theirs = cleanSavedState(await syncSavedJourneys(current()))
  } catch (e) {
    checkSession(e)
    return
  }
  if (!theirs || !signedIn.value) return
  // whatever changed here in the meantime stays, the next sync takes it along
  const merged = mergeSaved(theirs, current(), serverNow())
  if (JSON.stringify(merged) !== JSON.stringify(current())) store(merged, false)
}

/**
 * Keeps the list in step with the account: on signing in (the device's own
 * connections go to the account then) and whenever the app comes back to the
 * front. Call once at start; returns a function that stops it.
 */
export function startSavedSync(): () => void {
  const stop = watch(signedIn, (on) => on && void syncSaved(), { immediate: true })
  const onVisible = () => document.visibilityState === 'visible' && void syncSaved()
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    stop()
    document.removeEventListener('visibilitychange', onVisible)
  }
}
