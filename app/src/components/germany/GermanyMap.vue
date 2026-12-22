<script setup lang="ts">
import 'maplibre-gl/dist/maplibre-gl.css'
import { Map as MapLibreMap, setWorkerUrl, type AddLayerObject, type CanvasSource, type GeoJSONSource, type MapMouseEvent } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { stateOf } from '@shared/districts'
import { cellsAround, statCell } from '@shared/stats'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { filter, germany, heat, place, useLoaded } from '@/composables/useGermanyStats'
import { theme } from '@/composables/useTheme'
import { formatNumber } from '@/i18n'
import { districtDelays, region } from '@/lib/germanyStats'
import { HEAT_BOUNDS, HEAT_COLORS, heatCanvas, heatCenter, heatExtent, heatOf, type Heat } from '@/lib/heatmap'
import { applyBaseStyle, BASE_STYLE_URL, MAP_COLORS, recolorLayer, type MapColors } from '@/lib/mapStyle'
import { reducedMotion } from '@/lib/motion'
import { averageMinutes, percent } from '@/lib/usualDelay'
import Icon from '../Icon.vue'
import StatsNote from './StatsNote.vue'

/** Where in Germany the delays are highest: a heat map, the latest district in the strongest red; a tap tells the numbers of the district there. */
const { t } = useI18n()

useLoaded(germany, heat)

setWorkerUrl(workerUrl)

const GERMANY: [number, number, number, number] = [5.7, 47.2, 15.2, 55.1]
const { west, south, east, north } = HEAT_BOUNDS
const CORNERS: [[number, number], [number, number], [number, number], [number, number]] = [
  [west, north],
  [east, north],
  [east, south],
  [west, south],
]
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
const DISTRICT_ZOOM = 8
/** From the colors of one period or vehicle class to those of the next. */
const BLEND_MS = 450
/** height of the numbers and the scale over the map */
const COVERED = 210

const container = ref<HTMLDivElement>()
const failed = ref(false)
let map: MapLibreMap | null = null
const picture = heatCanvas()
let frame = 0

/** The map as last loaded in full: the cells and how late the districts are come on their own, but belong together. */
const shown = shallowRef<Heat>(heatOf([], new Map()))
watch(
  [heat.data, heat.stale, germany.data, germany.stale],
  () => {
    if (!heat.data.value || heat.stale.value || !germany.data.value || germany.stale.value) return
    const { cells } = heat.data.value
    shown.value = heatOf(cells, districtDelays(germany.data.value, filter.value, cells.map(([, district]) => district)))
  },
  { immediate: true },
)
const cells = computed(() => shown.value.cells)
/** What there is to say about loading: of the one that is still missing. */
const source = computed(() => (germany.failed.value || (heat.data.value && !germany.data.value) ? germany : heat))
const picked = computed(() => (place.value && germany.data.value ? region(germany.data.value, place.value.key, filter.value) : null))
const pickedName = computed(() => (picked.value ? (picked.value.name ?? t(`states.${picked.value.key}`)) : ''))
const live = computed(() => germany.data.value?.period === 'now')

const scale = computed(() => ({ background: `linear-gradient(to right, ${HEAT_COLORS[theme.value].join(', ')})` }))
/** The delays below the scale, one below each color; a single one where all are the same. */
const ticks = computed(() => {
  const { stops } = shown.value
  const last = stops.length - 1
  return stops
    .map((s, i) => (i === last ? averageMinutes(s) : formatNumber(s / 60, s / 60 < 9.95 ? 1 : 0)))
    .filter((_, i) => i === last || stops[0] < stops[last])
})

/* ---- on the map ---- */

/** Draws the colors anew; animated they flow over from those before. */
function drawHeat(animate: boolean) {
  const m = map
  const source = m?.getSource('heat') as CanvasSource | undefined
  if (!m || !source || !picture) return
  cancelAnimationFrame(frame)
  picture.next(shown.value, theme.value)
  // the map takes over what is on the canvas only while it plays
  source.play()
  let start: number | null = null
  const step = (now: number) => {
    start ??= now
    const at = animate ? Math.min(1, (now - start) / BLEND_MS) : 1
    picture.blend(at * at * (3 - 2 * at))
    if (at < 1) {
      frame = requestAnimationFrame(step)
      return
    }
    source.pause()
    m.triggerRepaint()
  }
  frame = requestAnimationFrame(step)
}

const cellsOf = (key: string) => cells.value.filter(([, district]) => (key.length === 2 ? stateOf(district) === key : district === key))

function drawPicked() {
  const p = place.value
  // a state is too big for a dot
  const at = p && p.key.length === 5 ? (p.at ?? heatCenter(cellsOf(p.key))) : null
  void (map?.getSource('picked') as GeoJSONSource | undefined)?.setData(
    at ? { type: 'Feature', geometry: { type: 'Point', coordinates: [at.lon, at.lat] }, properties: {} } : EMPTY,
  )
}

/** Goes to a place picked in a list; one tapped on the map is in view already. */
function reveal(animate: boolean) {
  const p = place.value
  if (!map || !p || p.at) return
  const found = cellsOf(p.key)
  const duration = animate ? 500 : 0
  if (p.key.length === 2) {
    const extent = heatExtent(found)
    if (extent) map.fitBounds(extent, { padding: { top: 20, bottom: COVERED, left: 20, right: 20 }, duration })
    return
  }
  const center = heatCenter(found)
  if (center) map.easeTo({ center: [center.lon, center.lat], zoom: DISTRICT_ZOOM, offset: [0, -COVERED / 2], duration })
}

function eachLayer(c: MapColors, add: (layer: AddLayerObject) => void) {
  add({
    id: 'picked',
    type: 'circle',
    source: 'picked',
    paint: { 'circle-radius': 7, 'circle-color': c.ink, 'circle-stroke-color': c.casing, 'circle-stroke-width': 3 },
  })
}

function onClick(e: MapMouseEvent) {
  const { lat, lng: lon } = e.lngLat
  const cell = statCell(lat, lon)
  const byName = new Map(cells.value.map((c) => [c[0], c]))
  const hit = [cell, ...cellsAround(cell)].map((c) => byName.get(c)).find((c) => c?.[1])
  place.value = hit ? { key: hit[1], at: { lat, lon } } : null
}

onMounted(() => {
  const m = new MapLibreMap({
    container: container.value!,
    style: BASE_STYLE_URL,
    bounds: GERMANY,
    fitBoundsOptions: { padding: { top: 8, bottom: 84, left: 8, right: 8 } },
    minZoom: 3.5,
    maxZoom: 11,
    maxPitch: 0,
    dragRotate: false,
    touchPitch: false,
    attributionControl: {
      compact: true,
      customAttribution: `${t('map.timetableData')}: <a href="https://transitous.org" target="_blank">Transitous</a>`,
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
    // the compact attribution starts expanded and would cover the scale
    container.value?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')
    if (picture) m.addSource('heat', { type: 'canvas', canvas: picture.canvas, coordinates: CORNERS, animate: false })
    m.addSource('picked', { type: 'geojson', data: EMPTY })
    // borders and names stay on top of the colors
    const above = m.getStyle().layers.find((l) => l.id.startsWith('boundary') || l.type === 'symbol')?.id
    if (picture) m.addLayer({ id: 'heat', type: 'raster', source: 'heat', paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 0 } }, above)
    eachLayer(MAP_COLORS[theme.value], (layer) => m.addLayer(layer))
    drawHeat(!reducedMotion())
    drawPicked()
    reveal(false)
  })
  m.on('click', onClick)
})

watch(theme, (now) => {
  const m = map
  if (!m?.getLayer('picked')) return // still loading: takes the theme of then
  applyBaseStyle(m, now)
  eachLayer(MAP_COLORS[now], (layer) => recolorLayer(m, layer))
  // at once, like the map below
  drawHeat(false)
})
watch(shown, (_, before) => {
  drawHeat(!reducedMotion())
  drawPicked()
  // picked in a list before the map had its data
  if (!before.cells.length) reveal(false)
})
watch(place, () => {
  drawPicked()
  reveal(true)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  map?.remove()
  map = null
  // a place that was only tapped does not come back; one from a list is picked anew there
  place.value = null
})
</script>

<template>
  <div class="heat">
    <div ref="container" class="canvas" role="region" :aria-label="t('germany.mapLabel')" />
    <p v-if="failed" class="failed">{{ t('map.loadFailed') }}</p>

    <div class="over">
      <div class="note"><StatsNote :source="source" :empty="!cells.length">{{ t('germany.nothing') }}</StatsNote></div>

      <div v-if="place" class="card" aria-live="polite">
        <div class="card-head">
          <div>
            <strong>{{ pickedName || t('stats.noData') }}</strong>
            <span v-if="picked?.name">{{ t(`states.${picked.state}`) }}</span>
          </div>
          <button class="close" type="button" :aria-label="t('common.close')" @click="place = null"><Icon name="close" /></button>
        </div>
        <dl v-if="picked">
          <div>
            <dt>{{ t('stats.delay') }}</dt>
            <dd>{{ averageMinutes(picked.avg) }}</dd>
          </div>
          <div>
            <dt>{{ t('stats.punctual') }}</dt>
            <dd>{{ percent(picked.punctual) }}</dd>
          </div>
          <div>
            <dt>{{ live ? t('germany.vehicles') : t('germany.measurements') }}</dt>
            <dd>{{ formatNumber(picked.count) }}</dd>
          </div>
        </dl>
      </div>

      <div v-if="ticks.length" class="legend">
        <div class="legend-head">
          <span>{{ t('stats.delay') }}</span>
          <span v-if="!place" class="hint">{{ t('germany.tapMap') }}</span>
        </div>
        <span class="scale" :style="scale" />
        <span class="ticks">
          <span v-for="(tick, i) in ticks" :key="i">{{ tick }}</span>
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.heat {
  position: absolute;
  inset: 0;
  background: var(--map-land);
}

.canvas {
  position: absolute;
  inset: 0;
}

/* over the legend; the map does not reach the screen edge */
.canvas :deep(.maplibregl-ctrl-bottom-right) {
  bottom: auto;
  top: 0;
}

.canvas :deep(.maplibregl-ctrl-attrib) {
  border-radius: 0 0 0 10px;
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

.over {
  position: absolute;
  left: calc(var(--safe-left) + 12px);
  right: calc(var(--safe-right) + 12px);
  bottom: calc(var(--safe-bottom) + 12px);
  display: grid;
  gap: 8px;
  max-width: 420px;
  margin: 0 auto;
  pointer-events: none;
}

.note:empty {
  display: none;
}

.card,
.legend,
.note > * {
  pointer-events: auto;
}

.card,
.legend {
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--surface);
  box-shadow: var(--shadow-float);
}

.card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.card-head strong {
  display: block;
  font-size: 17px;
  line-height: 1.25;
}

.card-head span {
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
}

.close {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  margin: -8px -10px -8px 0;
  padding: 0;
  border: 0;
  border-radius: var(--radius);
  background: none;
  color: var(--ink-soft);
}

.close svg {
  width: 20px;
  height: 20px;
}

.close:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: -2px;
}

dl {
  display: grid;
  grid-template-columns: repeat(3, auto);
  gap: 10px;
  margin: 10px 0 0;
}

dt {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-soft);
}

dd {
  margin: 1px 0 0;
  font-size: 18px;
  font-weight: 700;
}

.legend-head {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-soft);
}

.hint {
  font-weight: 500;
  text-align: right;
}

.scale {
  display: block;
  height: 10px;
  margin: 7px 0 4px;
  border-radius: 3px;
}

.ticks {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink-soft);
}

.ticks :only-child {
  margin-left: auto;
}
</style>
