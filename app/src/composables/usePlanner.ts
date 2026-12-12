import type { Journey, PlaceMatch } from '@shared/types'
import { computed, ref, shallowRef, watch } from 'vue'
import { t } from '@/i18n'
import { ApiError, fetchPlan, type PlanQuery } from '@/lib/api'
import { serverNow } from '@/lib/clock'
import { pushRecent } from '@/lib/recents'
import { loadJson, saveJson } from '@/lib/storage'
import { locate } from './useGeolocation'

/**
 * State of the connection search. Lives outside the view, so the form and the
 * results survive a trip to the live map and back.
 */

export type PlannerPlace = Pick<PlaceMatch, 'id' | 'name' | 'type' | 'lat' | 'lon' | 'area'> & {
  /** the user's own position, located again for every search */
  mine?: boolean
}

export type RecentSearch = { from: PlannerPlace; to: PlannerPlace }

const PLACES_KEY = 'livetransit.planner.places'
const RECENT_KEY = 'livetransit.planner.recent'
const SEARCHES_KEY = 'livetransit.planner.searches'
const MAX_RECENT = 8
const MAX_SEARCHES = 5

export const fromPlace = ref<PlannerPlace | null>(null)
export const toPlace = ref<PlannerPlace | null>(null)
export const arriveBy = ref(false)
/** epoch seconds; null = now */
export const when = ref<number | null>(null)

/** stations used in searches, newest first ("Mein Standort" is offered anyway) */
export const recentPlaces = ref<PlannerPlace[]>([])
/** from → to of the last successful searches, newest first */
export const recentSearches = ref<RecentSearch[]>([])

const searchKey = (s: RecentSearch) => `${s.from.id}>${s.to.id}`

/** "Mein Standort" is stored with its name: show it in the current language. */
function localized<T extends PlannerPlace | null>(p: T): T {
  return p?.mine ? { ...p, name: t('common.myLocation') } : p
}

// Preferences answer asynchronously: whatever the user did in the meantime wins.
void Promise.all([
  loadJson<{ from: PlannerPlace | null; to: PlannerPlace | null }>(PLACES_KEY, { from: null, to: null }),
  loadJson<PlannerPlace[]>(RECENT_KEY, []),
  loadJson<RecentSearch[]>(SEARCHES_KEY, []),
]).then(([places, stations, searches]) => {
  fromPlace.value ??= localized(places.from)
  toPlace.value ??= localized(places.to)
  if (recentPlaces.value.length === 0) recentPlaces.value = stations
  if (recentSearches.value.length === 0) {
    recentSearches.value = searches.map((s) => ({ from: localized(s.from), to: localized(s.to) }))
  }
})

watch([fromPlace, toPlace], ([from, to]) => saveJson(PLACES_KEY, { from, to }))

export function rememberPlace(p: PlannerPlace) {
  if (p.mine) return
  recentPlaces.value = pushRecent(recentPlaces.value, p, (r) => r.id, MAX_RECENT)
  saveJson(RECENT_KEY, recentPlaces.value)
}

export function clearRecentPlaces() {
  recentPlaces.value = []
  saveJson(RECENT_KEY, [])
}

function rememberSearch(s: RecentSearch) {
  recentSearches.value = pushRecent(recentSearches.value, s, searchKey, MAX_SEARCHES)
  saveJson(SEARCHES_KEY, recentSearches.value)
}

export function forgetSearch(s: RecentSearch) {
  recentSearches.value = recentSearches.value.filter((r) => searchKey(r) !== searchKey(s))
  saveJson(SEARCHES_KEY, recentSearches.value)
}

/** Fills in a recent search and runs it again (at the chosen time). */
export function repeatSearch(s: RecentSearch) {
  fromPlace.value = s.from
  toPlace.value = s.to
  void search()
}

export function swapPlaces() {
  ;[fromPlace.value, toPlace.value] = [toPlace.value, fromPlace.value]
}

// ---- results ----

export const journeys = shallowRef<Journey[]>([])
export const searching = ref(false)
export const paging = ref<'earlier' | 'later' | null>(null)
export const planError = ref<string | null>(null)
/** server time of the last successful search, null = nothing searched yet */
export const searchedAt = ref<number | null>(null)
/** the places the shown results belong to (names for walks from/to an address) */
export const resultPlaces = shallowRef<{ from: PlannerPlace; to: PlannerPlace } | null>(null)

const cursors = ref<{ earlier: string | null; later: string | null }>({ earlier: null, later: null })
export const canPageEarlier = computed(() => !!cursors.value.earlier)
export const canPageLater = computed(() => !!cursors.value.later)

let lastQuery: PlanQuery | null = null
let controller: AbortController | null = null

function placeParam(p: PlannerPlace): string {
  return p.type === 'STOP' && !p.mine ? p.id : `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`
}

const journeyKey = (j: Journey) =>
  `${j.dep}|${j.arr}|${j.legs.map((l) => (l.kind === 'transit' ? l.tripId : 'walk')).join(',')}`

function merge(a: Journey[], b: Journey[]): Journey[] {
  const seen = new Set<string>()
  const out: Journey[] = []
  for (const j of [...a, ...b]) {
    const k = journeyKey(j)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(j)
  }
  return out.sort((x, y) => x.dep - y.dep || x.arr - y.arr)
}

/** Problems with the request itself; the message is meant for the user. */
class PlannerInputError extends Error {}

function messageFor(e: unknown): string {
  if (e instanceof PlannerInputError) return e.message
  if (e instanceof ApiError) {
    if (e.status === 503) return t('planner.errors.busy')
    if (e.status === 422) return t('planner.errors.noRoute')
    if (e.status === 504) return t('planner.errors.timeout')
  }
  return t('planner.errors.failed')
}

async function resolve(p: PlannerPlace): Promise<PlannerPlace> {
  if (!p.mine) return p
  const pos = await locate()
  return { ...p, lat: pos.lat, lon: pos.lon }
}

export async function search() {
  const from = fromPlace.value
  const to = toPlace.value
  if (!from || !to) return
  controller?.abort()
  const ctrl = (controller = new AbortController())
  searching.value = true
  paging.value = null
  planError.value = null
  try {
    let a: PlannerPlace
    let b: PlannerPlace
    try {
      ;[a, b] = await Promise.all([resolve(from), resolve(to)])
    } catch {
      throw new PlannerInputError(t('planner.errors.location'))
    }
    const query: PlanQuery = {
      from: placeParam(a),
      to: placeParam(b),
      arriveBy: arriveBy.value,
      time: when.value ?? undefined,
    }
    if (query.from === query.to) throw new PlannerInputError(t('planner.errors.same'))
    const plan = await fetchPlan(query, ctrl.signal)
    if (ctrl.signal.aborted) return
    lastQuery = query
    journeys.value = plan.journeys
    cursors.value = { earlier: plan.earlier, later: plan.later }
    resultPlaces.value = { from: a, to: b }
    searchedAt.value = serverNow()
    rememberPlace(from)
    rememberPlace(to)
    rememberSearch({ from, to })
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
    planError.value = messageFor(e)
  } finally {
    if (controller === ctrl) searching.value = false
  }
}

export async function page(dir: 'earlier' | 'later') {
  const cursor = cursors.value[dir]
  if (!cursor || !lastQuery || paging.value || searching.value) return
  const ctrl = (controller = new AbortController())
  paging.value = dir
  planError.value = null
  try {
    const plan = await fetchPlan({ ...lastQuery, cursor }, ctrl.signal)
    journeys.value = dir === 'earlier' ? merge(plan.journeys, journeys.value) : merge(journeys.value, plan.journeys)
    // only move the cursor of the side we paged; the other end stays where it was
    cursors.value = { ...cursors.value, [dir]: plan[dir] }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') planError.value = messageFor(e)
  } finally {
    if (controller === ctrl) paging.value = null
  }
}
