import type { StopEvent, StopEventKind, StopInfo } from '@shared/types'
import { ref, shallowRef, watch } from 'vue'
import { fetchStopBoard, fetchStopInfo } from '@/lib/api'

const REFRESH_MS = 30_000

/** Station currently shown in the sheet (null = none). */
export const selectedStopId = ref<string | null>(null)
export const stopInfo = shallowRef<StopInfo | null>(null)
export const boardKind = ref<StopEventKind>('departures')
export const boardEvents = shallowRef<StopEvent[]>([])
export const boardLoading = ref(false)
export const boardError = ref<string | null>(null)
/** Cursor for the events after the loaded ones, null = nothing more. */
export const boardCursor = ref<string | null>(null)
export const boardLoadingMore = ref(false)

let timer: ReturnType<typeof setInterval> | undefined
let infoController: AbortController | null = null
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
      boardCursor.value = board.nextCursor
    }
    boardError.value = null
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
    if (initial) boardError.value = kind === 'departures' ? 'Abfahrten konnten nicht geladen werden.' : 'Ankünfte konnten nicht geladen werden.'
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

function restartBoard(id: string) {
  clearInterval(timer)
  boardEvents.value = []
  boardCursor.value = null
  boardError.value = null
  extraPages = false
  void loadBoard(id, boardKind.value, true)
  timer = setInterval(() => {
    if (document.visibilityState === 'visible') void loadBoard(id, boardKind.value, false)
  }, REFRESH_MS)
}

watch(selectedStopId, (id, old) => {
  if (id === old) return
  infoController?.abort()
  boardController?.abort()
  clearInterval(timer)
  stopInfo.value = null
  if (!id) {
    boardKind.value = 'departures'
    boardEvents.value = []
    boardLoading.value = false
    return
  }
  void loadInfo(id)
  // a new station starts with its departures; switching the tab reloads the board on its own
  if (boardKind.value !== 'departures') boardKind.value = 'departures'
  else restartBoard(id)
})

watch(boardKind, () => {
  if (selectedStopId.value) restartBoard(selectedStopId.value)
})
