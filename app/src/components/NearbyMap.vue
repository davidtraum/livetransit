<script setup lang="ts">
import 'maplibre-gl/dist/maplibre-gl.css'
import { Map as MapLibreMap, setWorkerUrl, type AddLayerObject, type GeoJSONSource, type MapMouseEvent, type PointLike } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { nearbyBounds, type NearbyStop } from '@shared/nearby'
import type { UserPosition } from '@/composables/useGeolocation'
import { theme } from '@/composables/useTheme'
import { applyBaseStyle, BASE_STYLE_URL, LABEL_FONT, MAP_COLORS, recolorLayer, type MapColors } from '@/lib/mapStyle'
import { MODE_STYLE } from '@/lib/theme'

/**
 * Small map for "Haltestellen in der Nähe": the own position and the stations
 * of the list. Tapping a station selects it, tapping elsewhere clears that.
 */
const props = defineProps<{
  stops: readonly NearbyStop[]
  /** where the stations were searched around */
  from: { lat: number; lon: number }
  /** the own position as it is now (the dot follows it) */
  position: UserPosition | null
  selected: string | null
}>()
const emit = defineEmits<{ select: [id: string | null] }>()
const { t } = useI18n()

setWorkerUrl(workerUrl)

const ME = '#2577c8'
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
/** room around the stations, so markers and their names are not cut off at the edge */
const PADDING = { top: 44, bottom: 44, left: 64, right: 64 }
const MAX_FIT_ZOOM = 16
/** how far from a marker (px) a tap still counts */
const HIT = 18
const STOP_LAYERS = ['nearby-stop', 'nearby-stop-selected']

const container = ref<HTMLDivElement>()
const failed = ref(false)
let map: MapLibreMap | null = null

function source(id: string): GeoJSONSource | undefined {
  return map?.getSource(id) as GeoJSONSource | undefined
}

function stopData(): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: props.stops.map((n, rank) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [n.stop.lon, n.stop.lat] },
      properties: {
        id: n.stop.id,
        name: n.stop.name,
        // the most important vehicle class, as the first dot in the list
        color: n.stop.modes[0] ? MODE_STYLE[n.stop.modes[0]].color : MAP_COLORS[theme.value].ink,
        selected: n.stop.id === props.selected,
        rank,
      },
    })),
  }
}

function updateStops() {
  void source('nearby-stops')?.setData(stopData())
}

function updateMe() {
  const p = props.position
  if (!map) return
  void source('me')?.setData(
    p ? { type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: {} } : EMPTY,
  )
  if (!p) return
  // radius in pixels doubles with every zoom level: r(z) = r(0) * 2^z
  const r0 = (p.accuracy * 512) / (40_075_016.686 * Math.cos((p.lat * Math.PI) / 180))
  map.setPaintProperty('me-accuracy', 'circle-radius', ['interpolate', ['exponential', 2], ['zoom'], 0, r0, 22, r0 * 2 ** 22])
}

const SELECTED = ['get', 'selected'] as ['get', string]

function eachLayer(c: MapColors, add: (layer: AddLayerObject) => void) {
  add({
    id: 'nearby-stop',
    type: 'circle',
    source: 'nearby-stops',
    filter: ['!', SELECTED],
    // in list order on top: stations first, then the nearest ones
    layout: { 'circle-sort-key': ['-', 0, ['get', 'rank']] },
    paint: {
      'circle-radius': 7,
      'circle-color': c.casing,
      'circle-stroke-color': ['get', 'color'],
      'circle-stroke-width': 3,
    },
  })

  // --- own position: above the stations, as on the big map ---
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
    paint: { 'circle-radius': 8, 'circle-color': ME, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 },
  })

  // --- the tapped station on top of everything ---
  add({
    id: 'nearby-stop-halo',
    type: 'circle',
    source: 'nearby-stops',
    filter: SELECTED,
    paint: { 'circle-radius': 20, 'circle-color': ['get', 'color'], 'circle-opacity': 0.2 },
  })
  add({
    id: 'nearby-stop-selected',
    type: 'circle',
    source: 'nearby-stops',
    filter: SELECTED,
    paint: {
      'circle-radius': 10,
      'circle-color': ['get', 'color'],
      'circle-stroke-color': c.casing,
      'circle-stroke-width': 3.5,
    },
  })
  add({
    id: 'nearby-stop-label',
    type: 'symbol',
    source: 'nearby-stops',
    filter: ['!', SELECTED],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': LABEL_FONT,
      'text-size': 12,
      'text-anchor': 'top',
      'text-offset': [0, 0.9],
      'text-max-width': 10,
      // where names collide, the one higher up in the list keeps its name
      'symbol-sort-key': ['get', 'rank'],
    },
    paint: { 'text-color': c.ink, 'text-halo-color': c.casing, 'text-halo-width': 2 },
  })
  add({
    id: 'nearby-stop-label-selected',
    type: 'symbol',
    source: 'nearby-stops',
    filter: SELECTED,
    layout: {
      'text-field': ['get', 'name'],
      'text-font': LABEL_FONT,
      'text-size': 14,
      'text-anchor': 'top',
      'text-offset': [0, 1.1],
      'text-max-width': 12,
      'text-allow-overlap': true,
    },
    paint: { 'text-color': c.ink, 'text-halo-color': c.casing, 'text-halo-width': 2.5 },
  })
}

function onClick(e: MapMouseEvent) {
  if (!map) return
  const box: [PointLike, PointLike] = [
    [e.point.x - HIT, e.point.y - HIT],
    [e.point.x + HIT, e.point.y + HIT],
  ]
  let best: { id: string; dist: number } | null = null
  for (const f of map.queryRenderedFeatures(box, { layers: STOP_LAYERS })) {
    const id = f.properties?.id as string | undefined
    if (!id) continue
    const p = map.project((f.geometry as GeoJSON.Point).coordinates as [number, number])
    const dist = Math.hypot(p.x - e.point.x, p.y - e.point.y)
    if (!best || dist < best.dist) best = { id, dist }
  }
  emit('select', best?.id ?? null)
}

/** A station selected from outside (or right at the edge) comes fully into view. */
function reveal(id: string | null) {
  const s = id ? props.stops.find((n) => n.stop.id === id)?.stop : null
  if (!map || !s) return
  const p = map.project([s.lon, s.lat])
  const canvas = map.getCanvas()
  const inView =
    p.x > PADDING.left &&
    p.x < canvas.clientWidth - PADDING.right &&
    p.y > PADDING.top &&
    p.y < canvas.clientHeight - PADDING.bottom - 20 // its name sits below the marker
  if (!inView) map.easeTo({ center: [s.lon, s.lat], duration: 400 })
}

onMounted(() => {
  const m = new MapLibreMap({
    container: container.value!,
    style: BASE_STYLE_URL,
    bounds: nearbyBounds(props.from, props.stops),
    fitBoundsOptions: { padding: PADDING, maxZoom: MAX_FIT_ZOOM },
    minZoom: 9,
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
  m.touchZoomRotate.disableRotation()
  m.keyboard.disableRotation()

  m.on('error', (e) => {
    if (m.isStyleLoaded() || failed.value) return
    console.error(e.error)
    failed.value = true
  })
  m.once('style.load', () => applyBaseStyle(m, theme.value))
  m.on('load', () => {
    // the compact attribution starts expanded and would cover the stations at the bottom
    container.value?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')
    m.addSource('me', { type: 'geojson', data: EMPTY })
    m.addSource('nearby-stops', { type: 'geojson', data: EMPTY })
    eachLayer(MAP_COLORS[theme.value], (layer) => m.addLayer(layer))
    updateMe()
    updateStops()
  })
  m.on('click', onClick)
  for (const layer of STOP_LAYERS) {
    m.on('mouseenter', layer, () => (m.getCanvas().style.cursor = 'pointer'))
    m.on('mouseleave', layer, () => (m.getCanvas().style.cursor = ''))
  }
})

watch(theme, (now) => {
  const m = map
  if (!m?.getLayer('background')) return // still loading: takes the theme of then
  applyBaseStyle(m, now)
  eachLayer(MAP_COLORS[now], (layer) => recolorLayer(m, layer))
  updateStops()
})
watch(() => props.position, updateMe)
watch(() => props.stops, updateStops)
watch(
  () => props.selected,
  (id) => {
    updateStops()
    reveal(id)
  },
)

onBeforeUnmount(() => {
  map?.remove()
  map = null
})
</script>

<template>
  <div class="nearby-map">
    <div ref="container" class="canvas" />
    <p v-if="failed" class="failed">{{ t('map.loadFailed') }}</p>
  </div>
</template>

<style scoped>
.nearby-map {
  position: absolute;
  inset: 0;
  background: var(--map-land);
}

.canvas {
  position: absolute;
  inset: 0;
}

/* the app-wide rule lifts it above the home indicator; here the map does not reach the screen edge */
.canvas :deep(.maplibregl-ctrl-bottom-right) {
  bottom: 0;
}

.failed {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
  padding: 24px;
  text-align: center;
  font-weight: 500;
  color: var(--ink-soft);
}
</style>
