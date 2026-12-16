import { prepareSegment, type PreparedSegment } from '@shared/geo'
import { MODE_PRIORITY } from '@shared/modes'
import type { LonLat } from '@shared/polyline'
import type { JourneyStop, TripDetails } from '@shared/types'
import { computed, ref, shallowRef, watch } from 'vue'
import { t } from '@/i18n'
import { fetchTrip } from '@/lib/api'
import { formatDuration, formatTime, serverNow } from '@/lib/clock'
import { isRide, type TripsById } from '@shared/journey'
import { journeyShape, journeyStations, stationStay, type JourneyStation } from '@/lib/journeyMap'
import { pillImageId } from '@/lib/pills'
import { MODE_STYLE } from '@/lib/theme'
import { activeJourney, currentJourney, journeyNow, journeyTrips } from './useJourney'
import { positionOn, type VehicleFeatureProps } from './useVehicles'

/*
 * The journey you are on, shown on the map ("Fahrt" › "Karte"): its rides
 * along the tracks, the stations where you get on, change and get off. The
 * routes come from the live data of the vehicles; the journey loads that for
 * the rides ahead, the map loads the ones behind you on top.
 */

/** The journey is on the map (its sheet is open). */
export const journeyMapOpen = ref(false)
/** Routes of the journey's rides are loading. */
export const journeyMapLoading = ref(false)

/** live data of rides the journey does not load (any more), by trip id */
const extraTrips = shallowRef<TripsById>({})
/** could not be loaded; tried again the next time the map opens */
const failed = new Set<string>()
let loads = 0

const allTrips = computed<TripsById>(() => ({ ...extraTrips.value, ...journeyTrips.value }))

/** What to draw; null while the map does not show the journey. */
export const journeyMapShape = computed(() =>
  journeyMapOpen.value && currentJourney.value ? journeyShape(currentJourney.value, allTrips.value, journeyNow.value) : null,
)

async function loadRoutes() {
  const a = activeJourney.value
  if (!journeyMapOpen.value || !a) return
  const have = allTrips.value
  const ids = [...new Set(a.journey.legs.filter(isRide).map((l) => l.tripId))].filter((id) => !have[id] && !failed.has(id))
  if (!ids.length) return
  loads++
  journeyMapLoading.value = true
  const results = await Promise.allSettled(ids.map((id) => fetchTrip(id)))
  const next = { ...extraTrips.value }
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') next[ids[i]] = r.value
    else failed.add(ids[i])
  })
  extraTrips.value = next
  if (--loads === 0) journeyMapLoading.value = false
}

watch(journeyMapOpen, (open) => {
  if (open) failed.clear()
  void loadRoutes()
})

// another journey, or the same with other rides: only the routes of its rides stay
watch(
  () => activeJourney.value?.journey,
  (j) => {
    const ids = new Set(j?.legs.filter(isRide).map((l) => l.tripId))
    extraTrips.value = Object.fromEntries(Object.entries(extraTrips.value).filter(([id]) => ids.has(id)))
    void loadRoutes()
  },
)

/** The vehicles of the rides still ahead (the one you are on included): they stand out on the map. */
export const journeyMapVehicles = computed<string[]>(() => {
  const j = currentJourney.value
  if (!journeyMapOpen.value || !j) return []
  const now = journeyNow.value
  return [...new Set(j.legs.filter(isRide).filter((l) => (l.to.time ?? l.to.scheduled ?? 0) > now).map((l) => l.tripId))]
})

/** the decoded route of a vehicle's run, by its live data */
const routes = new WeakMap<TripDetails, PreparedSegment[]>()

function routeOf(trip: TripDetails): PreparedSegment[] {
  let r = routes.get(trip)
  if (!r) {
    r = trip.segments.map((seg) => prepareSegment(seg, trip.precision))
    routes.set(trip, r)
  }
  return r
}

/** A vehicle shows from shortly before it leaves the first stop of its run (as in the "Fahrt" tab), not waiting there for hours. */
const ON_ITS_WAY_LEAD_SECONDS = 120

/**
 * The only vehicles on the map while it shows the journey: those of its rides
 * still ahead that are on their way, where they are right now. Placed by their
 * own live data (and shared GPS from on board), so they show at any zoom and
 * whatever the filter of vehicle classes hides.
 */
export function journeyVehicleFeatures(): GeoJSON.FeatureCollection<GeoJSON.Point, VehicleFeatureProps> {
  const trips = allTrips.value
  const now = serverNow()
  const features: GeoJSON.Feature<GeoJSON.Point, VehicleFeatureProps>[] = []
  for (const id of journeyMapVehicles.value) {
    const trip = trips[id]
    const route = trip ? routeOf(trip) : []
    if (!trip || !route.length || now < route[0].dep - ON_ITS_WAY_LEAD_SECONDS) continue
    const p = positionOn(id, route, now, now)
    if (!p) continue
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: p.pos },
      properties: { id, mode: trip.mode, line: trip.line, icon: pillImageId(trip.mode, trip.line), prio: MODE_PRIORITY[trip.mode], live: false },
    })
  }
  return { type: 'FeatureCollection', features }
}

/* ---- labels ---- */

const timeOf = (s: JourneyStop) => s.time ?? s.scheduled

/** Second line under a station's name: when you leave or arrive, and how long you have to change. */
function stationNote(s: JourneyStation, next: JourneyStation | undefined): string {
  // a change with a walk to another station: the station you walk to says when it goes on
  if (s.dep && (s.role === 'start' || !s.arr)) return t('journeyMap.dep', { time: formatTime(timeOf(s.dep.stop)) })
  if (s.role === 'end' && s.arr) return t('journeyMap.arr', { time: formatTime(timeOf(s.arr.stop)) })
  const stay = stationStay(s, next)
  return stay != null && stay >= 60 ? t('journeyMap.change', { duration: formatDuration(stay) }) : t('journey.transfer')
}

/** The journey as map data: lines (rides and walks) and points (stations and stops), with their labels. */
export const journeyMapFeatures = computed(() => {
  const shape = journeyMapShape.value
  const j = currentJourney.value
  if (!shape || !j) return null
  const stations = journeyStations(j)
  const notes = new Map(stations.map((s, n) => [s.key, stationNote(s, stations[n + 1])]))
  const lines: GeoJSON.FeatureCollection<GeoJSON.LineString> = {
    type: 'FeatureCollection',
    features: shape.lines.map((l) => ({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: l.coords },
      properties: { kind: l.kind, past: l.past, color: l.mode ? MODE_STYLE[l.mode].color : '#23272b' },
    })),
  }
  const points: GeoJSON.FeatureCollection<GeoJSON.Point> = {
    type: 'FeatureCollection',
    features: shape.points.map((p) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: p.coord },
      properties: {
        kind: p.kind,
        name: p.name,
        note: p.station ? (notes.get(p.station) ?? '') : '',
        past: p.past,
        cancelled: p.cancelled,
        color: MODE_STYLE[p.mode].color,
        // start and goal win over changes when labels collide
        rank: p.kind === 'start' || p.kind === 'end' ? 0 : p.kind === 'change' ? 1 : 2,
      },
    })),
  }
  return { lines, points }
})

/* ---- where the map looks ---- */

export type JourneyFocus = { bounds: [LonLat, LonLat] } | { center: LonLat }

/** Asks the map to look at part of the journey; a new object every time, so the same place can be asked twice. */
export const journeyFocus = shallowRef<JourneyFocus | null>(null)

export function focusOnMap(target: JourneyFocus) {
  journeyFocus.value = { ...target }
}
