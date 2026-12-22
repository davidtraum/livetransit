<script setup lang="ts">
import 'maplibre-gl/dist/maplibre-gl.css'
import type { ExpressionSpecification } from '@maplibre/maplibre-gl-style-spec'
import { Map as MapLibreMap, setWorkerUrl, type AddLayerObject, type GeoJSONSource, type MapMouseEvent, type PointLike } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ownDotCovered } from '@shared/checkin'
import { ALL_MODE_GROUPS } from '@shared/modes'
import type { LonLat } from '@shared/polyline'
import { checkin } from '@/composables/useCheckin'
import { userPosition } from '@/composables/useGeolocation'
import {
  journeyFocus,
  journeyMapFeatures,
  journeyMapOpen,
  journeyMapShape,
  journeyMapVehicles,
  journeyVehicleFeatures,
  type JourneyFocus,
} from '@/composables/useJourneyMap'
import { isDesktop } from '@/composables/useLayout'
import { mapInstance, overlayInset, searchPin } from '@/composables/useMap'
import { selectedStopId, stopInfo } from '@/composables/useStation'
import { getStop, startStopLoading } from '@/composables/useStops'
import { theme } from '@/composables/useTheme'
import { toast } from '@/composables/useToast'
import {
  following,
  selectedGps,
  selectedId,
  selectedPosition,
  trip,
  tripProgress,
  tripSegments,
} from '@/composables/useTrip'
import { getVehicle, hiddenModes, startVehicleLoading, vehicleFeatures } from '@/composables/useVehicles'
import { t } from '@/i18n'
import { applyBaseStyle, BASE_STYLE_URL, LABEL_FONT, MAP_COLORS, recolorLayer, type MapColors } from '@/lib/mapStyle'
import { pickHit, type MapHit } from '@/lib/mapHit'
import { drawPill, parsePillImageId, pillImageId } from '@/lib/pills'
import { MODE_STYLE } from '@/lib/theme'

setWorkerUrl(workerUrl)

/** From this zoom on vehicles are drawn as line badges instead of dots. */
const PILL_ZOOM = 12.5
const VIEW_KEY = 'livetransit.view'
const DEFAULT_VIEW = { center: [10.45, 51.16] as [number, number], zoom: 5.8 }
const TOP_INSET = 84 // search bar
/** the journey on the map has no search bar on top */
const JOURNEY_TOP_INSET = 24

const router = useRouter()
const container = ref<HTMLDivElement>()

let map: MapLibreMap | null = null
let raf = 0
let stopLoading: (() => void) | null = null
let stopStopLoading: (() => void) | null = null
let routeTimer: ReturnType<typeof setInterval> | undefined
let forceVehicleRender = true
let lastVehicleRender = 0
/** position of each vehicle in the drawn data, to tell which of two stacked ones is on top */
let vehicleOrder = new Map<string, number>()
let selectedShown = false
/** vehicles with shared GPS in the last render: only then the live rings need animating */
let liveShown = 0
let lastLivePulse = 0
/** where the checked-in vehicle is drawn right now; null = not on the map */
let checkinDrawnAt: LonLat | null = null
/** the own position dot hides behind the checked-in vehicle while that is drawn right on it */
let meHidden = false
let focusPending = false
let followEaseUntil = 0
let tripSelectedAt = 0
let stopFocusPending = false
let stopSelectedAt = 0
/**
 * What of the journey ("Fahrt" › "Karte") the camera is to show: all of it, or a part picked in its
 * list; null once you move the map yourself. Like a selected station, it is aimed at again while the
 * sheet settles (`REFOCUS_MS`), and the whole journey also when more of it arrives.
 */
let journeyTarget: JourneyFocus | 'all' | null = null
let journeyTargetAt = 0
let journeyFocusPending = false
/**
 * A sheet settles its height a moment after opening, and its padding animation cuts off a running
 * camera move. Until then, aim at the selected vehicle or station again whenever the padding changes.
 */
const REFOCUS_MS = 3000

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
const LIVE = '#2f9e44'
/** own position, the app's blue */
const ME = '#2577c8'
/** one live pulse, in ms */
const LIVE_PERIOD = 2000

const VEHICLE_LAYERS = ['vehicle-dot', 'vehicle-pill', 'journey-vehicle', 'selected-pill']
const STOP_LAYERS = ['stops-rail', 'stops-local', 'stop-labels-rail', 'stop-labels-local', 'selected-stop']
/** busy stations win label collisions */
const BY_IMPORTANCE = ['-', 0, ['get', 'importance']] as unknown as ExpressionSpecification

const byMode = (pick: (m: (typeof MODE_STYLE)['bus']) => string) =>
  ['match', ['get', 'mode'], ...ALL_MODE_GROUPS.flatMap((m) => [m, pick(MODE_STYLE[m])]), '#999999'] as unknown as ExpressionSpecification

function source(id: string): GeoJSONSource | undefined {
  return map?.getSource(id) as GeoJSONSource | undefined
}

function readView(): { center: [number, number]; zoom: number } {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null')
    if (v && Array.isArray(v.center) && typeof v.zoom === 'number') return v
  } catch {
    /* corrupt entry */
  }
  return DEFAULT_VIEW
}

/** Radius of the live ring: hugs a dot when zoomed out, peeks out behind a badge when zoomed in. */
function liveRadius(scale: number): ExpressionSpecification {
  return ['interpolate', ['linear'], ['zoom'], 5, 6 * scale, 9, 8 * scale, PILL_ZOOM - 0.01, 11 * scale, PILL_ZOOM, 17 * scale, 16, 20 * scale]
}

const LIVE_FILTER = ['==', ['get', 'live'], true] as unknown as ExpressionSpecification
const NO_JOURNEY_VEHICLE = ['==', ['get', 'id'], ''] as unknown as ExpressionSpecification

function addSources(m: MapLibreMap) {
  for (const id of ['stops', 'selected-stop', 'route', 'route-stops', 'journey-lines', 'journey-points', 'vehicles', 'search-pin', 'me', 'selected']) {
    m.addSource(id, { type: 'geojson', data: EMPTY })
  }
}

/** Everything the app draws on the map, bottom to top; again with other colors when the theme changes. */
function eachLayer(c: MapColors, add: (layer: AddLayerObject) => void) {
  // --- stations: rail stations from MIN_STOP_ZOOM, bus & tram stops only further in ---
  add({
    id: 'stops-local',
    type: 'circle',
    source: 'stops',
    minzoom: 14.5,
    filter: ['!', ['get', 'rail']],
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 14.5, 2.5, 17, 5],
      'circle-color': c.casing,
      'circle-stroke-color': c.stop,
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 14.5, 1.5, 17, 2],
    },
  })
  add({
    id: 'stops-rail',
    type: 'circle',
    source: 'stops',
    filter: ['get', 'rail'],
    layout: { 'circle-sort-key': ['get', 'importance'] },
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 3, 14, 4.5, 17, 7],
      'circle-color': c.casing,
      'circle-stroke-color': c.ink,
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 15, 2.5],
    },
  })
  add({
    id: 'stop-labels-local',
    type: 'symbol',
    source: 'stops',
    minzoom: 15.5,
    filter: ['!', ['get', 'rail']],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': LABEL_FONT,
      'text-size': 11,
      'text-anchor': 'top',
      'text-offset': [0, 0.7],
      'text-max-width': 10,
      'symbol-sort-key': BY_IMPORTANCE,
    },
    paint: { 'text-color': c.stopText, 'text-halo-color': c.casing, 'text-halo-width': 1.5 },
  })
  add({
    id: 'stop-labels-rail',
    type: 'symbol',
    source: 'stops',
    minzoom: 13.5,
    filter: ['get', 'rail'],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': LABEL_FONT,
      'text-size': 12,
      'text-anchor': 'top',
      'text-offset': [0, 0.8],
      'text-max-width': 11,
      'symbol-sort-key': BY_IMPORTANCE,
    },
    paint: { 'text-color': c.ink, 'text-halo-color': c.casing, 'text-halo-width': 2 },
  })

  // --- route of the selected vehicle ---
  add({
    id: 'route-casing',
    type: 'line',
    source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': c.casing, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 5, 14, 12] },
  })
  add({
    id: 'route-line',
    type: 'line',
    source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['case', ['get', 'past'], c.pastLine, ['get', 'color']],
      'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2.5, 14, 6.5],
    },
  })
  add({
    id: 'route-stops',
    type: 'circle',
    source: 'route-stops',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 2, 14, 5.5],
      'circle-color': c.casing,
      'circle-stroke-color': ['case', ['get', 'past'], c.pastRing, ['get', 'color']],
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 6, 1.5, 14, 3],
    },
  })
  add({
    id: 'route-stop-labels',
    type: 'symbol',
    source: 'route-stops',
    minzoom: 11,
    layout: {
      'text-field': ['get', 'name'],
      'text-font': LABEL_FONT,
      'text-size': 12,
      'text-anchor': 'left',
      'text-offset': [0.9, 0],
      'text-optional': true,
      'text-max-width': 12,
    },
    paint: {
      'text-color': ['case', ['get', 'past'], c.pastText, c.ink],
      'text-halo-color': c.casing,
      'text-halo-width': 2,
    },
  })

  // --- the journey you are on ("Fahrt" › "Karte"): rides, walks between stations, stations; below the vehicles ---
  const JOURNEY_PAST = ['get', 'past'] as unknown as ExpressionSpecification
  const kindIs = (...kinds: string[]) => ['in', ['get', 'kind'], ['literal', kinds]] as unknown as ExpressionSpecification
  add({
    id: 'journey-casing',
    type: 'line',
    source: 'journey-lines',
    filter: kindIs('ride'),
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': c.casing, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 6, 14, 13] },
  })
  add({
    id: 'journey-walk',
    type: 'line',
    source: 'journey-lines',
    filter: kindIs('walk'),
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['case', JOURNEY_PAST, c.pastRing, c.ink],
      'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2, 14, 4],
      // dots
      'line-dasharray': [0.1, 2],
    },
  })
  add({
    id: 'journey-line',
    type: 'line',
    source: 'journey-lines',
    filter: kindIs('ride'),
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['case', JOURNEY_PAST, c.pastLine, ['get', 'color']],
      'line-width': ['interpolate', ['linear'], ['zoom'], 6, 3, 14, 7],
    },
  })
  add({
    id: 'journey-stops',
    type: 'circle',
    source: 'journey-points',
    filter: kindIs('stop'),
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 2, 14, 5],
      'circle-color': c.casing,
      'circle-stroke-color': ['case', JOURNEY_PAST, c.pastRing, ['get', 'color']],
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 6, 1.5, 14, 3],
    },
  })
  // start and goal filled, changes as a ring
  add({
    id: 'journey-stations',
    type: 'circle',
    source: 'journey-points',
    filter: kindIs('start', 'change', 'end'),
    layout: { 'circle-sort-key': ['-', 0, ['get', 'rank']] },
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 6, 14, 9],
      'circle-color': ['case', kindIs('change'), c.casing, JOURNEY_PAST, c.pastDot, c.ink],
      'circle-stroke-color': ['case', kindIs('change'), ['case', JOURNEY_PAST, c.pastChange, c.ink], c.casing],
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 6, 3, 14, ['case', kindIs('change'), 4, 3]],
    },
  })
  add({
    id: 'journey-stop-labels',
    type: 'symbol',
    source: 'journey-points',
    minzoom: 12,
    filter: kindIs('stop'),
    layout: {
      'text-field': ['get', 'name'],
      'text-font': LABEL_FONT,
      'text-size': 11.5,
      'text-anchor': 'left',
      'text-offset': [0.8, 0],
      'text-optional': true,
      'text-max-width': 12,
    },
    paint: {
      'text-color': ['case', JOURNEY_PAST, c.pastText, c.note],
      'text-halo-color': c.casing,
      'text-halo-width': 2,
    },
  })
  add({
    id: 'journey-station-labels',
    type: 'symbol',
    source: 'journey-points',
    filter: kindIs('start', 'change', 'end'),
    layout: {
      'text-field': [
        'format',
        ['get', 'name'],
        {},
        '\n',
        {},
        ['get', 'note'],
        { 'font-scale': 0.85, 'text-color': ['case', JOURNEY_PAST, c.pastText, c.note] },
      ] as unknown as ExpressionSpecification,
      'text-font': LABEL_FONT,
      'text-size': 13,
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
      'text-radial-offset': 1.1,
      'text-justify': 'auto',
      'text-max-width': 14,
      'symbol-sort-key': ['get', 'rank'],
    },
    paint: {
      'text-color': ['case', JOURNEY_PAST, c.pastText, c.ink],
      'text-halo-color': c.casing,
      'text-halo-width': 2,
    },
  })

  // --- selected station: below the vehicles, so trains can be watched pulling in ---
  add({
    id: 'selected-stop-halo',
    type: 'circle',
    source: 'selected-stop',
    paint: { 'circle-radius': 18, 'circle-color': c.ink, 'circle-opacity': 0.12 },
  })
  add({
    id: 'selected-stop',
    type: 'circle',
    source: 'selected-stop',
    paint: {
      'circle-radius': 8,
      'circle-color': c.casing,
      'circle-stroke-color': c.ink,
      'circle-stroke-width': 4,
    },
  })
  add({
    id: 'selected-stop-label',
    type: 'symbol',
    source: 'selected-stop',
    layout: {
      'text-field': ['get', 'name'],
      'text-font': LABEL_FONT,
      'text-size': 14,
      'text-anchor': 'top',
      'text-offset': [0, 1.3],
      'text-max-width': 14,
      'text-allow-overlap': true,
    },
    paint: { 'text-color': c.ink, 'text-halo-color': c.casing, 'text-halo-width': 2.5 },
  })

  // --- vehicles with GPS from people on board: a pulsing live ring behind them ---
  add({
    id: 'vehicle-live-pulse',
    type: 'circle',
    source: 'vehicles',
    filter: LIVE_FILTER,
    paint: { 'circle-radius': liveRadius(1), 'circle-color': LIVE, 'circle-opacity': 0 },
  })
  add({
    id: 'vehicle-live',
    type: 'circle',
    source: 'vehicles',
    filter: LIVE_FILTER,
    paint: {
      'circle-radius': liveRadius(1),
      'circle-color': LIVE,
      'circle-opacity': 0.3,
      'circle-stroke-color': LIVE,
      'circle-stroke-width': 2,
    },
  })

  // --- vehicles: dots with a thin darker ring when zoomed out ---
  add({
    id: 'vehicle-edge',
    type: 'circle',
    source: 'vehicles',
    maxzoom: PILL_ZOOM,
    layout: { 'circle-sort-key': ['get', 'prio'] },
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 3.6, 9, 5.2, 12.5, 7.5],
      'circle-color': byMode((s) => s.dark),
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 5, 1, 10, 2],
      'circle-stroke-color': c.casing,
    },
  })
  add({
    id: 'vehicle-dot',
    type: 'circle',
    source: 'vehicles',
    maxzoom: PILL_ZOOM,
    layout: { 'circle-sort-key': ['get', 'prio'] },
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 2.6, 9, 4.1, 12.5, 6.3],
      'circle-color': byMode((s) => s.color),
    },
  })
  // --- vehicles: line badges when zoomed in ---
  add({
    id: 'vehicle-pill',
    type: 'symbol',
    source: 'vehicles',
    minzoom: PILL_ZOOM,
    layout: {
      'icon-image': ['get', 'icon'],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'symbol-sort-key': ['get', 'prio'],
      'icon-size': ['interpolate', ['linear'], ['zoom'], PILL_ZOOM, 0.82, 16, 1],
    },
  })

  // --- the vehicles of the journey ("Fahrt" › "Karte"): badges at every zoom, so you see where yours is ---
  add({
    id: 'journey-vehicle',
    type: 'symbol',
    source: 'vehicles',
    filter: NO_JOURNEY_VEHICLE,
    layout: {
      'icon-image': ['get', 'icon'],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'icon-size': ['interpolate', ['linear'], ['zoom'], 6, 0.75, PILL_ZOOM, 0.82, 16, 1],
    },
  })

  // --- search result pin ---
  add({
    id: 'search-pin',
    type: 'circle',
    source: 'search-pin',
    paint: {
      'circle-radius': 9,
      'circle-color': c.ink,
      'circle-stroke-color': c.casing,
      'circle-stroke-width': 3,
    },
  })
  add({
    id: 'search-pin-label',
    type: 'symbol',
    source: 'search-pin',
    layout: {
      'text-field': ['get', 'name'],
      'text-font': LABEL_FONT,
      'text-size': 13,
      'text-anchor': 'top',
      'text-offset': [0, 1.1],
      'text-max-width': 14,
    },
    paint: { 'text-color': c.ink, 'text-halo-color': c.casing, 'text-halo-width': 2 },
  })

  // --- own position ---
  add({
    id: 'me-accuracy',
    type: 'circle',
    source: 'me',
    paint: {
      'circle-radius': 0,
      'circle-color': ME,
      'circle-opacity': 0.12,
      'circle-stroke-color': ME,
      'circle-stroke-opacity': 0.35,
      'circle-stroke-width': 1,
      'circle-pitch-alignment': 'map',
    },
  })
  add({
    id: 'me-dot',
    type: 'circle',
    source: 'me',
    paint: {
      'circle-radius': 8,
      'circle-color': ME,
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 3,
    },
  })

  // --- selected vehicle on top of everything ---
  add({
    id: 'selected-live',
    type: 'circle',
    source: 'selected',
    filter: LIVE_FILTER,
    paint: {
      'circle-radius': 22,
      'circle-color': LIVE,
      'circle-opacity': 0.3,
      'circle-stroke-color': LIVE,
      'circle-stroke-width': 2,
    },
  })
  add({
    id: 'selected-pulse',
    type: 'circle',
    source: 'selected',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['get', 'pulse'], 0, 14, 1, 38],
      'circle-color': ['get', 'color'],
      'circle-opacity': ['interpolate', ['linear'], ['get', 'pulse'], 0, 0.4, 1, 0],
    },
  })
  add({
    id: 'selected-pill',
    type: 'symbol',
    source: 'selected',
    layout: {
      'icon-image': ['get', 'icon'],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
  })
}

/** Other colors for the base map, the app's layers and the badges drawn so far; the data on the map stays. */
function applyTheme() {
  // the style is still loading: its handlers take the theme of then
  if (!map?.getLayer('background')) return
  const m = map
  const colors = MAP_COLORS[theme.value]
  applyBaseStyle(m, theme.value)
  eachLayer(colors, (layer) => recolorLayer(m, layer))
  for (const id of m.listImages()) {
    const pill = parsePillImageId(id)
    if (pill) m.updateImage(id, drawPill(pill.mode, pill.line, pill.size, colors.casing).image)
  }
}

function renderVehicles(ts: number) {
  if (!map) return
  const zoom = map.getZoom()
  // closer zoom = vehicles move more pixels per second = more updates
  const interval = zoom >= 15 ? 50 : zoom >= 13 ? 140 : zoom >= 11 ? 400 : 900
  if (!forceVehicleRender && ts - lastVehicleRender < interval) return
  forceVehicleRender = false
  lastVehicleRender = ts
  // the journey on the map: its own vehicles, nothing else
  const data = journeyMapOpen.value ? journeyVehicleFeatures() : vehicleFeatures(map.getBounds(), selectedId.value)
  const live = data.features.reduce((n, f) => n + (f.properties.live ? 1 : 0), 0)
  if (!live && liveShown) map.setPaintProperty('vehicle-live-pulse', 'circle-opacity', 0)
  liveShown = live
  void source('vehicles')?.setData(data)
  vehicleOrder = new Map(data.features.map((f, i) => [f.properties.id, i]))
  // the selected vehicle is drawn by renderSelected
  const c = checkin.value
  if (c && c.tripId !== selectedId.value) {
    const own = data.features.find((f) => f.properties.id === c.tripId)
    checkinDrawnAt = own ? (own.geometry.coordinates as LonLat) : null
  }
}

/** Lets the live rings pulse outwards; costs a repaint, so only while there are any. */
function renderLivePulse(ts: number) {
  if (!map || !liveShown || ts - lastLivePulse < 50) return
  lastLivePulse = ts
  const t = (ts % LIVE_PERIOD) / LIVE_PERIOD
  map.setPaintProperty('vehicle-live-pulse', 'circle-radius', liveRadius(1 + t * 0.9))
  map.setPaintProperty('vehicle-live-pulse', 'circle-opacity', 0.45 * (1 - t))
}

function renderSelected(ts: number) {
  if (!map) return
  const id = selectedId.value
  const pos = id ? selectedPosition() : null
  const info = id ? (trip.value ?? getVehicle(id)) : null
  if (id && id === checkin.value?.tripId) checkinDrawnAt = pos && info ? pos.pos : null
  if (!id || !pos || !info) {
    if (selectedShown) void source('selected')?.setData(EMPTY)
    selectedShown = false
    return
  }
  selectedShown = true
  void source('selected')?.setData({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: pos.pos },
    properties: {
      id,
      icon: pillImageId(info.mode, info.line, 'lg'),
      color: MODE_STYLE[info.mode].color,
      pulse: (ts % 1800) / 1800,
      live: !!selectedGps(),
    },
  })

  if (focusPending) {
    focusPending = false
    const visible = map.getBounds().contains(pos.pos) && map.getZoom() >= 11
    if (!visible) {
      followEaseUntil = performance.now() + 900
      map.easeTo({ center: pos.pos, zoom: Math.max(map.getZoom(), 13.5), padding: currentPadding(), duration: 800 })
    }
  }
  if (following.value && ts > followEaseUntil) map.jumpTo({ center: pos.pos })
}

function loop(ts: number) {
  raf = requestAnimationFrame(loop)
  if (!map || document.hidden) return
  renderVehicles(ts)
  renderLivePulse(ts)
  renderSelected(ts)
  renderMe()
  if (stopFocusPending) focusSelectedStop()
  if (journeyFocusPending) focusJourney()
}

/** Checked in and the vehicle is drawn right on the own position: the vehicle shows where you are, the dot only covers it. */
function renderMe() {
  if (!map) return
  const hide = !!checkin.value && ownDotCovered(checkinDrawnAt, userPosition.value, meHidden)
  if (hide === meHidden) return
  meHidden = hide
  for (const layer of ['me-accuracy', 'me-dot']) map.setLayoutProperty(layer, 'visibility', hide ? 'none' : 'visible')
}

function selectedStop(): { lon: number; lat: number; name: string } | null {
  const id = selectedStopId.value
  return id ? (getStop(id) ?? stopInfo.value) : null
}

function updateSelectedStop() {
  const s = selectedStop()
  void source('selected-stop')?.setData(
    s ? { type: 'Feature', geometry: { type: 'Point', coordinates: [s.lon, s.lat] }, properties: { name: s.name } } : EMPTY,
  )
}

/** Half a typical station label's width, and its height below the marker. */
const LABEL_MARGIN_X = 70
const LABEL_MARGIN_BOTTOM = 44

/** Brings the selected station into the part of the map the sheet and search bar leave free. */
function focusSelectedStop() {
  const s = selectedStop()
  if (!map || !s) return // coordinates arrive with the station details
  // judge where the station ends up, not where a padding animation happens to have it right now
  if (map.isMoving()) return
  stopFocusPending = false
  const p = map.project([s.lon, s.lat])
  const pad = currentPadding()
  const canvas = map.getCanvas()
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  // the name sits centered below the marker: leave room for it, not just for the dot
  const inView =
    p.x > pad.left + LABEL_MARGIN_X &&
    p.x < w - LABEL_MARGIN_X &&
    p.y > pad.top + 20 &&
    p.y < h - pad.bottom - LABEL_MARGIN_BOTTOM
  if (inView && map.getZoom() >= 13) return
  const center: [number, number] = [s.lon, s.lat]
  const zoom = Math.max(map.getZoom(), 15.5)
  // nearby: glide; far away (search, deep link): fly
  if (map.getBounds().contains(center)) map.easeTo({ center, zoom, padding: pad, duration: 500 })
  else map.flyTo({ center, zoom, padding: pad, speed: 1.6, essential: true })
}

function updateJourney() {
  const data = journeyMapFeatures.value
  void source('journey-lines')?.setData(data?.lines ?? EMPTY)
  void source('journey-points')?.setData(data?.points ?? EMPTY)
}

/**
 * Room around the journey when it is brought into view: the labels stick out to the right of the
 * stations (and the map buttons sit there); on wide screens the status pills cover the bottom.
 */
const journeyMargin = () =>
  isDesktop.value ? { top: 48, bottom: 110, left: 60, right: 140 } : { top: 48, bottom: 36, left: 40, right: 110 }

/** Brings the journey (or the part picked in its list) into the part of the map the sheet and search bar leave free. */
function focusJourney() {
  const target = journeyTarget
  if (!map || !target) {
    journeyFocusPending = false
    return
  }
  // judge where the padding ends up, not where its animation is
  if (map.isMoving()) return
  if (target === 'all' || 'bounds' in target) {
    const bounds = target === 'all' ? journeyMapShape.value?.bounds : target.bounds
    // the routes may still be loading
    if (!bounds) return
    journeyFocusPending = false
    map.fitBounds(bounds, { padding: journeyMargin(), maxZoom: 15, duration: 600 })
    return
  }
  journeyFocusPending = false
  map.easeTo({ center: target.center, zoom: Math.max(map.getZoom(), 15), duration: 600 })
}

/** Everything on the map that is not the journey; hidden while the map shows it (the vehicles: see `renderVehicles`). */
const NOT_THE_JOURNEY = [...STOP_LAYERS, 'search-pin', 'search-pin-label']

function applyJourneyMode() {
  if (!map) return
  const visibility = journeyMapOpen.value ? 'none' : 'visible'
  for (const layer of NOT_THE_JOURNEY) if (map.getLayer(layer)) map.setLayoutProperty(layer, 'visibility', visibility)
}

/** Which vehicles get a badge of their own: those of the journey's rides still ahead. */
function updateJourneyVehicles() {
  if (!map?.getLayer('journey-vehicle')) return
  const ids = journeyMapVehicles.value
  map.setFilter('journey-vehicle', ids.length ? (['in', ['get', 'id'], ['literal', ids]] as unknown as ExpressionSpecification) : NO_JOURNEY_VEHICLE)
}

function aimJourney(target: JourneyFocus | 'all' | null) {
  journeyTarget = target
  journeyTargetAt = performance.now()
  journeyFocusPending = !!target
}

function updateRoute() {
  const t = trip.value
  if (!map || !t) {
    void source('route')?.setData(EMPTY)
    void source('route-stops')?.setData(EMPTY)
    return
  }
  const progress = tripProgress(t)
  const color = MODE_STYLE[t.mode].color
  const pastSegments = progress.finished ? Infinity : progress.atStop ? progress.index : progress.index - 1
  void source('route')?.setData({
    type: 'FeatureCollection',
    features: tripSegments().map((s, i) => ({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: s.coords },
      properties: { past: i < pastSegments, color },
    })),
  })
  void source('route-stops')?.setData({
    type: 'FeatureCollection',
    features: t.stops.map((s, i) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      properties: { name: s.name, past: progress.finished || i < progress.index, color },
    })),
  })
}

function onMapClick(e: MapMouseEvent) {
  if (!map) return
  const pad = 14
  const box: [PointLike, PointLike] = [
    [e.point.x - pad, e.point.y - pad],
    [e.point.x + pad, e.point.y + pad],
  ]
  const layers = [...VEHICLE_LAYERS, ...STOP_LAYERS].filter((l) => map!.getLayer(l))
  const order = map.getLayersOrder()
  const hits: MapHit[] = []
  for (const f of map.queryRenderedFeatures(box, { layers })) {
    const isStop = STOP_LAYERS.includes(f.layer.id)
    const id = isStop && f.layer.id === 'selected-stop' ? selectedStopId.value : (f.properties?.id as string | undefined)
    if (!id) continue
    const coords = (f.geometry as GeoJSON.Point).coordinates as [number, number]
    const p = map.project(coords)
    const dist = Math.hypot(p.x - e.point.x, p.y - e.point.y)
    // painted on top: later layer, then higher priority, then later in the data
    const z = [order.indexOf(f.layer.id), Number(f.properties?.prio ?? 0), isStop ? 0 : (vehicleOrder.get(id) ?? -1)]
    hits.push({ kind: isStop ? 'stop' : 'trip', id, dist, z })
  }
  // whatever is drawn closest to the finger wins, vehicle or station
  const best = pickHit(hits, { trip: selectedId.value, stop: selectedStopId.value })
  if (best) {
    const current = best.kind === 'trip' ? selectedId.value : selectedStopId.value
    if (best.id !== current) void router.push({ name: best.kind, params: { id: best.id } })
    return
  }
  if (selectedId.value || selectedStopId.value) void router.push({ name: 'home' })
}

function setUserPosition() {
  const p = userPosition.value
  // a fix can come before the style has loaded (a check-in resumed at start); the load handler draws it then
  if (!map || !p || !map.getLayer('me-accuracy')) return
  void source('me')?.setData({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: {} })
  // radius in pixels doubles with every zoom level: r(z) = r(0) * 2^z
  const r0 = (p.accuracy * 512) / (40_075_016.686 * Math.cos((p.lat * Math.PI) / 180))
  map.setPaintProperty('me-accuracy', 'circle-radius', ['interpolate', ['exponential', 2], ['zoom'], 0, r0, 22, r0 * 2 ** 22])
}

function currentPadding() {
  const top = journeyMapOpen.value ? JOURNEY_TOP_INSET : TOP_INSET
  return { top, bottom: overlayInset.value.bottom, left: overlayInset.value.left, right: 0 }
}

function applyPadding(animate: boolean) {
  if (!map) return
  const padding = currentPadding()
  if (animate) map.easeTo({ padding, duration: 300 })
  else map.setPadding(padding)
}

onMounted(() => {
  const view = readView()
  const m = new MapLibreMap({
    container: container.value!,
    style: BASE_STYLE_URL,
    center: view.center,
    zoom: view.zoom,
    minZoom: 3,
    maxZoom: 18,
    maxPitch: 0,
    dragRotate: false,
    touchPitch: false,
    attributionControl: {
      compact: true,
      customAttribution: `${t('map.timetableData')}: <a href="https://transitous.org" target="_blank">Transitous</a>, <a href="https://developers.deutschebahn.com/db-api-marketplace/apis/product/open-boards" target="_blank">Deutsche Bahn</a>`,
    },
  })
  map = m
  if (import.meta.env.DEV) (window as unknown as { __map: MapLibreMap }).__map = m
  m.touchZoomRotate.disableRotation()
  m.keyboard.disableRotation()

  m.setMissingStyleImageResolver((id) => {
    const pill = parsePillImageId(id)
    if (!pill || m.hasImage(id)) return
    const { image, pixelRatio } = drawPill(pill.mode, pill.line, pill.size, MAP_COLORS[theme.value].casing)
    m.addImage(id, image, { pixelRatio })
  })

  let styleFailed = false
  m.on('error', (e) => {
    if (!m.isStyleLoaded() && !styleFailed) {
      styleFailed = true
      console.error(e.error)
      toast(t('map.loadFailed'))
    }
  })

  // before the first tiles are drawn, so a dark map does not start light
  m.once('style.load', () => applyBaseStyle(m, theme.value))
  m.on('load', () => {
    // the compact attribution starts expanded and would cover the status pill on phones
    container.value?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')
    addSources(m)
    eachLayer(MAP_COLORS[theme.value], (layer) => m.addLayer(layer))
    applyPadding(false)
    mapInstance.value = m
    stopLoading = startVehicleLoading(m, () => (forceVehicleRender = true))
    stopStopLoading = startStopLoading(m, (data) => {
      void source('stops')?.setData(data)
      // a deep-linked station may only now have its coordinates
      updateSelectedStop()
    })
    setUserPosition()
    updateRoute()
    updateSelectedStop()
    updateJourney()
    updateJourneyVehicles()
    applyJourneyMode()
    raf = requestAnimationFrame(loop)
  })

  m.on('click', onMapClick)
  for (const layer of [...VEHICLE_LAYERS, ...STOP_LAYERS]) {
    m.on('mouseenter', layer, () => (m.getCanvas().style.cursor = 'pointer'))
    m.on('mouseleave', layer, () => (m.getCanvas().style.cursor = ''))
  }
  m.on('dragstart', () => {
    following.value = false
    // whoever pans away from the selected station means it
    stopFocusPending = false
  })
  m.on('movestart', (e) => {
    // moved by hand (dragged, pinched, scrolled): the journey stays where you put it
    if (e.originalEvent) aimJourney(null)
  })
  m.on('moveend', () => {
    forceVehicleRender = true
    const c = m.getCenter()
    localStorage.setItem(VIEW_KEY, JSON.stringify({ center: [c.lng, c.lat], zoom: m.getZoom() }))
  })

  routeTimer = setInterval(updateRoute, 10_000)
})

watch(theme, applyTheme)
watch(userPosition, setUserPosition)
watch(
  () => checkin.value?.tripId,
  () => {
    // a new or ended check-in: find (or forget) its vehicle with the next frame
    checkinDrawnAt = null
    forceVehicleRender = true
  },
)
watch(trip, updateRoute)
watch(hiddenModes, () => (forceVehicleRender = true))
watch(
  overlayInset,
  () => {
    applyPadding(true)
    // re-check (and re-aim a camera move the padding animation just cut off)
    const now = performance.now()
    if (selectedId.value && now - tripSelectedAt < REFOCUS_MS) focusPending = true
    if (selectedStopId.value && now - stopSelectedAt < REFOCUS_MS) stopFocusPending = true
    if (journeyTarget && now - journeyTargetAt < REFOCUS_MS) journeyFocusPending = true
  },
  { deep: true },
)
watch(journeyMapOpen, (open) => {
  // only the journey: its vehicles, no other stations, more room on top without the search bar
  forceVehicleRender = true
  applyJourneyMode()
  applyPadding(true)
  aimJourney(open ? 'all' : null)
})
watch(journeyMapFeatures, updateJourney)
// more of the journey arrived (routes loaded, another way taken): all of it into view again, unless you moved the map
watch(
  () => journeyMapShape.value?.bounds?.flat().join(','),
  (key, old) => {
    if (key && key !== old && journeyTarget === 'all') journeyFocusPending = true
  },
)
watch(journeyFocus, (f) => f && aimJourney(f))
watch(() => journeyMapVehicles.value.join('|'), updateJourneyVehicles)
watch(selectedId, (id) => {
  forceVehicleRender = true
  focusPending = !!id
  tripSelectedAt = performance.now()
  updateRoute()
})
watch(following, (on) => {
  if (!on || !map) return
  const pos = selectedPosition()
  if (!pos) return
  followEaseUntil = performance.now() + 900
  map.easeTo({ center: pos.pos, zoom: Math.max(map.getZoom(), 14), duration: 800 })
})
watch(selectedStopId, (id) => {
  stopFocusPending = !!id
  stopSelectedAt = performance.now()
  updateSelectedStop()
})
watch(stopInfo, updateSelectedStop)
watch(searchPin, (pin) => {
  void source('search-pin')?.setData(
    pin
      ? { type: 'Feature', geometry: { type: 'Point', coordinates: [pin.lon, pin.lat] }, properties: { name: pin.name } }
      : EMPTY,
  )
})

onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  clearInterval(routeTimer)
  stopLoading?.()
  stopStopLoading?.()
  mapInstance.value = null
  map?.remove()
  map = null
})
</script>

<template>
  <div ref="container" class="map" />
</template>

<style scoped>
.map {
  position: absolute;
  inset: 0;
}
</style>
