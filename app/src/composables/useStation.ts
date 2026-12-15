import type { StationFacilities, StopEvent, StopEventKind, StopInfo } from '@shared/types'
import { ref, shallowRef, watch } from 'vue'
import { t } from '@/i18n'
import { fetchStationFacilities, fetchStopBoard, fetchStopInfo } from '@/lib/api'

const REFRESH_MS = 30_000
/** Facilities older than this are loaded again when the info tab opens (elevators break and get fixed). */
const FACILITIES_MAX_AGE_MS = 120_000

/** Tabs of the station sheet: the two boards and the station's facilities. */
export type StopTab = StopEventKind | 'info'

/** Station currently shown in the sheet (null = none). */
export const selectedStopId = ref<string | null>(null)
export const stopInfo = shallowRef<StopInfo | null>(null)
export const stopTab = ref<StopTab>('departures')
export const boardKind = ref<StopEventKind>('departures')
export const boardEvents = shallowRef<StopEvent[]>([])
/** Which board the loaded events belong to: after a tab switch the old ones stay until the new ones arrive. */
export const boardEventsKind = ref<StopEventKind>('departures')
export const boardLoading = ref(false)
export const boardError = ref<string | null>(null)
/** Cursor for the events after the loaded ones, null = nothing more. */
export const boardCursor = ref<string | null>(null)
export const boardLoadingMore = ref(false)

/** Facilities of the station shown (from DB), loaded when the info tab opens. */
export const facilities = shallowRef<StationFacilities | null>(null)
export const facilitiesLoading = ref(false)
export const facilitiesError = ref(false)

let timer: ReturnType<typeof setInterval> | undefined
let infoController: AbortController | null = null
let facilitiesController: AbortController | null = null
let facilitiesLoadedAt = 0
/** The tab went back to the board because another station was chosen, which loads its board anyway. */
let freshStation = false
/** The tab the next station opens with (default: its departures). */
let pendingTab: StopTab | null = null
/** Station whose facilities are being loaded. */
let facilitiesLoadingFor: string | null = null

const STOP_TABS: readonly StopTab[] = ['departures', 'arrivals', 'info']
export const isStopTab = (v: unknown): v is StopTab => STOP_TABS.includes(v as StopTab)

/**
 * Shows a station (null = none), on `tab` if given: a new station opens there,
 * the one already shown switches to it.
 */
export function showStop(id: string | null, tab?: StopTab) {
  if (id && id !== selectedStopId.value) pendingTab = tab ?? null
  else if (id && tab) stopTab.value = tab
  selectedStopId.value = id
}
let boardController: AbortController | null = null
/** Pages loaded beyond the first one; a refresh must keep them. */
let extraPages = false

const eventKey = (e: StopEvent) => `${e.tripId}|${e.scheduled}`

async function loadInfo(id: string) {
  infoController?.abort()
  infoController = new AbortController()
  try {
    const info = await fetchStopInfo(id, infoController.signal)
    if (selectedStopId.value === id) stopInfo.value = info
  } catch {
    // the board still works without the line list
  }
}

async function loadFacilities(id: string) {
  if (facilitiesLoadingFor === id) return
  facilitiesLoadingFor = id
  facilitiesController?.abort()
  facilitiesController = new AbortController()
  facilitiesLoading.value = true
  facilitiesError.value = false
  try {
    const f = await fetchStationFacilities(id, facilitiesController.signal)
    if (selectedStopId.value !== id) return
    facilities.value = f
    facilitiesLoadedAt = Date.now()
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
    if (selectedStopId.value === id) facilitiesError.value = true
  } finally {
    if (facilitiesLoadingFor === id) facilitiesLoadingFor = null
    if (selectedStopId.value === id) facilitiesLoading.value = false
  }
}

/** Loads the facilities of the station shown, unless fresh ones are there. */
export function refreshFacilities() {
  const id = selectedStopId.value
  if (!id) return
  if (facilities.value?.stopId === id && Date.now() - facilitiesLoadedAt < FACILITIES_MAX_AGE_MS) return
  void loadFacilities(id)
}

async function loadBoard(id: string, kind: StopEventKind, initial: boolean) {
  boardController?.abort()
  boardController = new AbortController()
  if (initial) boardLoading.value = true
  try {
    const board = await fetchStopBoard(id, kind, null, boardController.signal)
    if (selectedStopId.value !== id || boardKind.value !== kind) return
    if (extraPages && !initial) {
      // keep what later pages brought in, after the fresh first page
      const fresh = new Set(board.events.map(eventKey))
      const last = board.events.at(-1)?.time ?? 0
      const later = boardEvents.value.filter((e) => e.time > last && !fresh.has(eventKey(e)))
      boardEvents.value = [...board.events, ...later]
    } else {
      boardEvents.value = board.events
      boardEventsKind.value = kind
      boardCursor.value = board.nextCursor
    }
    boardError.value = null
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
    if (initial) {
      // the other tab's events would pass for this one's
      if (boardEventsKind.value !== kind) boardEvents.value = []
      boardError.value = t(kind === 'departures' ? 'stop.departuresFailed' : 'stop.arrivalsFailed')
    }
  } finally {
    if (selectedStopId.value === id && boardKind.value === kind) boardLoading.value = false
  }
}

/** Appends the next page of events. */
export async function loadMoreEvents() {
  const id = selectedStopId.value
  const kind = boardKind.value
  const cursor = boardCursor.value
  if (!id || !cursor || boardLoadingMore.value) return
  boardLoadingMore.value = true
  try {
    const board = await fetchStopBoard(id, kind, cursor)
    if (selectedStopId.value !== id || boardKind.value !== kind) return
    const have = new Set(boardEvents.value.map(eventKey))
    const added = board.events.filter((e) => !have.has(eventKey(e)))
    boardEvents.value = [...boardEvents.value, ...added]
    // an empty page means the timetable ends here (for today)
    boardCursor.value = added.length ? board.nextCursor : null
    extraPages = true
  } catch {
    // the button stays, tapping again retries
  } finally {
    boardLoadingMore.value = false
  }
}

/** keep = the same station on the other tab: its old events stay (dimmed) until the new ones arrive, so the sheet does not jump. */
function restartBoard(id: string, keep = false) {
  clearInterval(timer)
  if (!keep) boardEvents.value = []
  boardCursor.value = null
  boardError.value = null
  extraPages = false
  void loadBoard(id, boardKind.value, true)
  timer = setInterval(() => {
    // the info tab hides the board: no need to keep it fresh meanwhile
    if (document.visibilityState === 'visible' && stopTab.value !== 'info') void loadBoard(id, boardKind.value, false)
  }, REFRESH_MS)
}

watch(selectedStopId, (id, old) => {
  if (id === old) return
  infoController?.abort()
  boardController?.abort()
  facilitiesController?.abort()
  facilitiesLoadingFor = null
  clearInterval(timer)
  stopInfo.value = null
  facilities.value = null
  facilitiesLoading.value = false
  facilitiesError.value = false
  // a new station starts with its departures, unless asked for another tab (its board is loaded below, not by the tab switch)
  const tab = (id && pendingTab) || 'departures'
  pendingTab = null
  if (stopTab.value === 'info' && tab !== 'info') freshStation = true
  stopTab.value = tab
  if (!id) {
    boardKind.value = 'departures'
    boardEvents.value = []
    boardLoading.value = false
    return
  }
  void loadInfo(id)
  // the tab may have been on info already, then it does not load them on its own
  if (tab === 'info') void loadFacilities(id)
  boardEvents.value = []
  // switching the board reloads it on its own
  const kind = tab === 'info' ? 'departures' : tab
  if (boardKind.value !== kind) boardKind.value = kind
  else restartBoard(id)
})

watch(boardKind, () => {
  if (selectedStopId.value) restartBoard(selectedStopId.value, boardEvents.value.length > 0)
})

watch(stopTab, (tab, old) => {
  const fresh = freshStation
  freshStation = false
  if (tab === 'info') {
    refreshFacilities()
    return
  }
  if (tab !== boardKind.value) boardKind.value = tab
  // back from the info tab to the same board: it was not refreshed meanwhile
  else if (old === 'info' && !fresh && selectedStopId.value) void loadBoard(selectedStopId.value, tab, false)
})
