import type { GpsPlacement } from '@shared/checkin'
import { prepareSegment, type PreparedSegment, type VehiclePosition } from '@shared/geo'
import type { TripDetails, TripStop } from '@shared/types'
import { ref, shallowRef, watch } from 'vue'
import { t } from '@/i18n'
import { fetchTrip } from '@/lib/api'
import { serverNow } from '@/lib/clock'
import { gpsPlacement, NO_ROUTE } from './useGps'
import { drawnPosition, drawTime, getVehicle, positionOn, redrawVehicle, setDetailedVehicle, vehiclePosition } from './useVehicles'

const REFRESH_MS = 20_000

/** Trip currently shown in the sheet (null = none). */
export const selectedId = ref<string | null>(null)
export const trip = shallowRef<TripDetails | null>(null)
export const tripLoading = ref(false)
export const tripError = ref<string | null>(null)
/** Camera stays locked on the vehicle while true. */
export const following = ref(false)

let prepared: PreparedSegment[] = []
let timer: ReturnType<typeof setInterval> | undefined
let controller: AbortController | null = null

async function load(id: string, initial: boolean) {
  controller?.abort()
  controller = new AbortController()
  if (initial) tripLoading.value = true
  try {
    const details = await fetchTrip(id, controller.signal)
    if (selectedId.value !== id) return
    const before = rawPosition(id, prepared, drawTime(id))
    trip.value = details
    prepared = details.segments.map((s) => prepareSegment(s, details.precision))
    setDetailedVehicle(prepared.length ? id : null)
    // the trip details are newer than the map data (and than the last refresh) and can put the
    // vehicle a bit elsewhere, mostly further back: it glides over, or waits where it is for them
    if (before) redrawVehicle(id, before.pos, routeOf(id, prepared))
    tripError.value = null
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
    if (initial) tripError.value = t('trip.loadFailed')
  } finally {
    if (selectedId.value === id) tripLoading.value = false
  }
}

/** The selection ends: the vehicle goes back to the map data and glides (or waits) there from where it was drawn. */
function handBack(id: string) {
  const before = rawPosition(id, prepared, drawTime(id))
  setDetailedVehicle(null)
  if (before) redrawVehicle(id, before.pos, routeOf(id, NO_ROUTE))
}

watch(selectedId, (id, old) => {
  if (id === old) return
  if (old) handBack(old)
  clearInterval(timer)
  controller?.abort()
  trip.value = null
  prepared = []
  tripError.value = null
  if (!id) {
    following.value = false
    return
  }
  void load(id, true)
  timer = setInterval(() => document.visibilityState === 'visible' && load(id, false), REFRESH_MS)
})

/** Decoded shape of the selected trip, one entry per stop-to-stop hop. */
export function tripSegments(): readonly PreparedSegment[] {
  return prepared
}

/** The route a vehicle is drawn on: the given trip shape, else the map data. */
function routeOf(id: string, segs: readonly PreparedSegment[]): readonly PreparedSegment[] {
  return segs.length ? segs : (getVehicle(id)?.segments ?? NO_ROUTE)
}

/** Position at `at` by shared GPS, else on the given trip shape, else from the map data; no smoothing. */
function rawPosition(id: string, segs: readonly PreparedSegment[], at: number): VehiclePosition | null {
  return (segs.length ? positionOn(id, segs, at) : null) ?? vehiclePosition(id, at)
}

/**
 * Live position of the selected vehicle: shared GPS first, then the detailed trip shape, then the map data.
 * `pos` is where it is drawn: still gliding for a moment when newer data has moved it, and a bit ahead
 * of its data while it waits for newer data that has it further back.
 */
export function selectedPosition(): VehiclePosition | null {
  const id = selectedId.value
  if (!id) return null
  const p = rawPosition(id, prepared, drawTime(id))
  return p && { ...p, pos: drawnPosition(id, p.pos) }
}

/**
 * Shared GPS of the selected vehicle placed on its route; null = nobody on board shares it.
 * Until the full trip is loaded, on the route from the map data, like `selectedPosition`.
 */
export function selectedGps(): GpsPlacement | null {
  const id = selectedId.value
  if (!id) return null
  return gpsPlacement(id, prepared.length ? prepared : (getVehicle(id)?.segments ?? NO_ROUTE))
}

export interface TripProgress {
  /** index of the stop the vehicle is at or heading to; stops.length = finished */
  index: number
  atStop: boolean
  finished: boolean
}

const arrivalOf = (s: TripStop) => s.arr ?? s.scheduledArr ?? s.dep ?? s.scheduledDep ?? 0
const departureOf = (s: TripStop) => s.dep ?? s.scheduledDep ?? arrivalOf(s)

export function tripProgress(details: TripDetails, now = serverNow()): TripProgress {
  const stops = details.stops
  for (let i = 0; i < stops.length; i++) {
    if (now < arrivalOf(stops[i])) return { index: i, atStop: false, finished: false }
    if (now <= departureOf(stops[i]) || i === stops.length - 1) {
      const last = i === stops.length - 1
      return { index: i, atStop: true, finished: last && now > arrivalOf(stops[i]) + 60 }
    }
  }
  return { index: stops.length, atStop: false, finished: true }
}
