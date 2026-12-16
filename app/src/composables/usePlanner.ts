import { ALL_MODE_GROUPS } from '@shared/modes'
import { DEFAULT_PLAN_OPTIONS, isDefaultPlanOptions, validPlanOptions, type PlanOptions } from '@shared/planOptions'
import type { Journey, ModeGroup, PlaceMatch } from '@shared/types'
import { MAX_VIAS } from '@shared/via'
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

/** A stop the connection has to pass through ("Zwischenhalt"). Only stations, no addresses. */
export type PlannerVia = {
  place: PlannerPlace
  /** minimum stay in minutes; 0 = staying on board is fine */
  stay: number
}

export type RecentSearch = { from: PlannerPlace; to: PlannerPlace; via?: PlannerVia[] }

/** Choices for the minimum stay at a via stop, in minutes. */
export const VIA_STAYS = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240]

const PLACES_KEY = 'livetransit.planner.places'
const RECENT_KEY = 'livetransit.planner.recent'
const SEARCHES_KEY = 'livetransit.planner.searches'
const MODES_KEY = 'livetransit.planner.modes'
const OPTIONS_KEY = 'livetransit.planner.options'
/** only the bicycle, from before the other options */
const BIKES_KEY = 'livetransit.planner.bikes'
const MAX_RECENT = 8
const MAX_SEARCHES = 5

export const fromPlace = ref<PlannerPlace | null>(null)
export const toPlace = ref<PlannerPlace | null>(null)
export const arriveBy = ref(false)
/** epoch seconds; null = now */
export const when = ref<number | null>(null)
/** vehicles the connections may use, in the usual order; all of them unless the user left some out */
export const modes = ref<ModeGroup[]>([...ALL_MODE_GROUPS])
export const allModes = computed(() => modes.value.length === ALL_MODE_GROUPS.length)
/** further settings: bicycle, changes, step-free; the defaults unless the user changed them */
export const options = ref<PlanOptions>({ ...DEFAULT_PLAN_OPTIONS })
export const defaultOptions = computed(() => isDefaultPlanOptions(options.value))

/** Known groups of a stored or chosen list, in the usual order; all of them if none is left. */
export function validModes(list: unknown): ModeGroup[] {
  const picked = Array.isArray(list) ? ALL_MODE_GROUPS.filter((m) => list.includes(m)) : []
  return picked.length ? picked : [...ALL_MODE_GROUPS]
}

/** via stops in the order they are visited, at most MAX_VIAS */
export const viaStops = ref<PlannerVia[]>([])
export const canAddVia = computed(() => viaStops.value.length < MAX_VIAS)

/** stations used in searches, newest first ("Mein Standort" is offered anyway) */
export const recentPlaces = ref<PlannerPlace[]>([])
/** from → to of the last successful searches, newest first */
export const recentSearches = ref<RecentSearch[]>([])

/** the same route with other stays counts as the same search */
export const searchKey = (s: RecentSearch) => [s.from.id, ...(s.via ?? []).map((v) => v.place.id), s.to.id].join('>')

/** Stored via stops, as far as they still make sense. */
function validVias(list: unknown): PlannerVia[] {
  if (!Array.isArray(list)) return []
  return list
    .filter((v): v is PlannerVia => !!v?.place?.id && typeof v.stay === 'number' && v.stay >= 0)
    .slice(0, MAX_VIAS)
}

/** "Mein Standort" is stored with its name: show it in the current language. */
function localized<T extends PlannerPlace | null>(p: T): T {
  return p?.mine ? { ...p, name: t('common.myLocation') } : p
}

// Preferences answer asynchronously: whatever the user did in the meantime wins.
void Promise.all([
  loadJson<{ from: PlannerPlace | null; to: PlannerPlace | null; via?: PlannerVia[] }>(PLACES_KEY, { from: null, to: null }),
  loadJson<PlannerPlace[]>(RECENT_KEY, []),
  loadJson<RecentSearch[]>(SEARCHES_KEY, []),
  loadJson<ModeGroup[] | null>(MODES_KEY, null),
  loadJson<unknown>(OPTIONS_KEY, null),
  loadJson<boolean>(BIKES_KEY, false),
]).then(([places, stations, searches, storedModes, storedOptions, storedBikes]) => {
  if (allModes.value && storedModes) modes.value = validModes(storedModes)
  if (defaultOptions.value) {
    if (storedOptions) options.value = validPlanOptions(storedOptions)
    else if (storedBikes === true) options.value = { ...options.value, bikes: true }
  }
  fromPlace.value ??= localized(places.from)
  toPlace.value ??= localized(places.to)
  if (viaStops.value.length === 0) viaStops.value = validVias(places.via)
  if (recentPlaces.value.length === 0) recentPlaces.value = stations
  if (recentSearches.value.length === 0) {
    recentSearches.value = searches.map((s) => ({ from: localized(s.from), to: localized(s.to), via: validVias(s.via) }))
  }
})

watch([fromPlace, toPlace, viaStops], ([from, to, via]) => saveJson(PLACES_KEY, { from, to, via }), { deep: true })
watch(modes, (m) => saveJson(MODES_KEY, m))
watch(options, (o) => saveJson(OPTIONS_KEY, o))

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

/** Fills in a recent or saved search and runs it again (at the chosen time). */
export function repeatSearch(s: RecentSearch) {
  // a saved search may come from a device in another language
  fromPlace.value = localized(s.from)
  toPlace.value = localized(s.to)
  viaStops.value = (s.via ?? []).map((v) => ({ ...v }))
  void search()
}

/** Turns the route around: start and destination swap, the via stops come in reverse order. */
export function swapPlaces() {
  ;[fromPlace.value, toPlace.value] = [toPlace.value, fromPlace.value]
  viaStops.value = [...viaStops.value].reverse()
}

/** Adds a via stop after the others (passing through, no stay). */
export function addVia(place: PlannerPlace) {
  if (viaStops.value.length >= MAX_VIAS) return
  viaStops.value = [...viaStops.value, { place, stay: 0 }]
}

export function replaceVia(index: number, place: PlannerPlace) {
  viaStops.value = viaStops.value.map((v, i) => (i === index ? { ...v, place } : v))
}

export function setViaStay(index: number, stay: number) {
  viaStops.value = viaStops.value.map((v, i) => (i === index ? { ...v, stay } : v))
}

export function removeVia(index: number) {
  viaStops.value = viaStops.value.filter((_, i) => i !== index)
}

// ---- view ----

export type PlannerTab = 'search' | 'saved'
/** the tab the planner shows: the search with its results, or the saved connections */
export const plannerTab = ref<PlannerTab>('search')

export type NearbyTab = 'list' | 'map'
/** how "Haltestellen in der Nähe" shows the stations; kept for the session */
export const nearbyTab = ref<NearbyTab>('list')

// ---- results ----

export const journeys = shallowRef<Journey[]>([])
export const searching = ref(false)
export const paging = ref<'earlier' | 'later' | null>(null)
export const planError = ref<string | null>(null)
/** server time of the last successful search, null = nothing searched yet */
export const searchedAt = ref<number | null>(null)
/** the places the shown results belong to (names for walks from/to an address, via stops) */
export const resultPlaces = shallowRef<{ from: PlannerPlace; to: PlannerPlace; via: PlannerVia[] } | null>(null)

const cursors = ref<{ earlier: string | null; later: string | null }>({ earlier: null, later: null })
export const canPageEarlier = computed(() => !!cursors.value.earlier)
export const canPageLater = computed(() => !!cursors.value.later)
/** how often "früher"/"später" was loaded for the shown results, so a refresh brings the same range back */
let pagesLoaded = { earlier: 0, later: 0 }

let lastQuery: PlanQuery | null = null

/** What the form asks for right now (before resolving "my location"). */
function formSignature(): string | null {
  const from = fromPlace.value
  const to = toPlace.value
  if (!from || !to) return null
  const place = (p: PlannerPlace) => (p.mine ? 'mine' : p.id)
  return JSON.stringify([
    place(from),
    viaStops.value.map((v) => [place(v.place), v.stay]),
    place(to),
    arriveBy.value,
    when.value,
    modes.value,
    options.value,
  ])
}

const searchedSignature = ref<string | null>(null)
/** true while the form still matches the shown results, so searching again only refreshes them */
export const formMatchesResult = computed(
  () => searchedSignature.value !== null && formSignature() === searchedSignature.value,
)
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
  const via = viaStops.value.map((v) => ({ ...v }))
  if (!from || !to) return
  const signature = formSignature()
  // refreshing the shown search keeps what was loaded with "früher"/"später"
  const keep = signature !== null && signature === searchedSignature.value ? { ...pagesLoaded } : { earlier: 0, later: 0 }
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
    if (via.length) query.via = via.map((v) => ({ id: v.place.id, stay: v.stay }))
    if (!allModes.value) query.modes = [...modes.value]
    if (!defaultOptions.value) query.options = { ...options.value }
    if (query.from === query.to) throw new PlannerInputError(t('planner.errors.same'))
    // the same stop twice in a row (start, vias, destination) would make no sense
    const chain = [query.from, ...via.map((v) => v.place.id), query.to]
    if (chain.some((p, i) => i > 0 && p === chain[i - 1])) throw new PlannerInputError(t('planner.errors.viaSame'))
    const plan = await fetchPlan(query, ctrl.signal)
    if (ctrl.signal.aborted) return
    let list = plan.journeys
    const next = { earlier: plan.earlier, later: plan.later }
    const loaded = { earlier: 0, later: 0 }
    for (const dir of ['earlier', 'later'] as const) {
      while (loaded[dir] < keep[dir] && next[dir]) {
        let more
        try {
          more = await fetchPlan({ ...query, cursor: next[dir]! }, ctrl.signal)
        } catch (e) {
          if ((e as Error).name === 'AbortError') throw e
          break // show what came back; the rest can be paged again
        }
        list = dir === 'earlier' ? merge(more.journeys, list) : merge(list, more.journeys)
        next[dir] = more[dir]
        loaded[dir]++
      }
    }
    if (ctrl.signal.aborted) return
    lastQuery = query
    journeys.value = list
    cursors.value = next
    pagesLoaded = loaded
    resultPlaces.value = { from: a, to: b, via }
    searchedAt.value = serverNow()
    searchedSignature.value = signature
    rememberPlace(from)
    for (const v of via) rememberPlace(v.place)
    rememberPlace(to)
    rememberSearch(via.length ? { from, to, via } : { from, to })
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
    planError.value = messageFor(e)
  } finally {
    if (controller === ctrl) searching.value = false
  }
}

/** Forgets the shown results (and a search or paging still running), so the recent searches show again. */
function clearResults() {
  controller?.abort()
  controller = null
  lastQuery = null
  searching.value = false
  paging.value = null
  planError.value = null
  journeys.value = []
  cursors.value = { earlier: null, later: null }
  pagesLoaded = { earlier: 0, later: 0 }
  resultPlaces.value = null
  searchedAt.value = null
  searchedSignature.value = null
}

// without a start or a destination the results no longer belong to the form
watch(
  [fromPlace, toPlace],
  ([from, to]) => {
    if (!from || !to) clearResults()
  },
  { flush: 'sync' },
)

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
    pagesLoaded = { ...pagesLoaded, [dir]: pagesLoaded[dir] + 1 }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') planError.value = messageFor(e)
  } finally {
    if (controller === ctrl) paging.value = null
  }
}
