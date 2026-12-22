<script setup lang="ts">
import type { ModeGroup } from '@shared/types'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatDistance } from '@/i18n'
import { reducedMotion } from '@/lib/motion'
import { MODE_STYLE } from '@/lib/theme'
import DelayChip from '../DelayChip.vue'
import Icon from '../Icon.vue'
import LineBadge from '../LineBadge.vue'
import CoachBubble from './CoachBubble.vue'
import TapHint from './TapHint.vue'
import VehiclePill from './VehiclePill.vue'
import { useCelebration, type Place } from './demo'

/**
 * Finding your train: a small make-believe map with the search bar on top.
 * Vehicles drive along their routes; searching for a line lists it, and the
 * result (or a tap on the vehicle itself) opens a mini version of the trip
 * sheet, like on the real map.
 */
const props = defineProps<{ active: boolean }>()
const emit = defineEmits<{ done: [] }>()
const { t } = useI18n()

/*
 * Everything that matters sits in the 300×300 view box, which is always shown
 * whole; the map goes on beyond it for wider or taller stages. Routes run far
 * past the edges, so vehicles drive in and out of view instead of turning.
 */
const ROUTES: { mode: ModeGroup; d: string }[] = [
  { mode: 'suburban', d: 'M-160 330 C-40 270 90 210 150 150 S260 50 460 10' },
  { mode: 'tram', d: 'M40 -140 C60 30 100 100 150 150 S220 240 300 260 L460 300' },
  { mode: 'bus', d: 'M-160 140 C-40 100 40 72 100 72 S240 90 270 180 S300 330 320 460' },
  { mode: 'regional', d: 'M-160 205 C40 200 200 140 460 130' },
]

interface Vehicle {
  route: number
  line: string
  to: Place
  next: Place
  /** seconds, null = timetable only */
  delay: number | null
  /** share of the route per second; with `shuttle`, trips per second */
  speed: number
  /** where on the route it starts, 0–1 */
  offset: number
  /** drives back and forth between these shares of the route, slowing down at both ends */
  shuttle?: [number, number]
}

const VEHICLES: Vehicle[] = [
  { route: 0, line: 'S3', to: 'airport', next: 'central', delay: 0, speed: 0.024, offset: 0.25 },
  { route: 1, line: '12', to: 'central', next: 'market', delay: 120, speed: 0.09, offset: 0, shuttle: [0.4, 0.58] },
  { route: 2, line: '42', to: 'university', next: 'oldTown', delay: null, speed: 0.02, offset: 0.4 },
  { route: 3, line: 'RE5', to: 'central', next: 'fair', delay: 360, speed: 0.05, offset: 0.3, shuttle: [0.36, 0.66] },
  { route: 0, line: 'S3', to: 'oldTown', next: 'central', delay: 60, speed: -0.022, offset: 0.68 },
]
/** the train the search finds: it shuttles in the middle of the map, so it never leaves */
const SEARCHED = 3
/** what gets typed into the search, letter by letter */
const QUERY = VEHICLES[SEARCHED].line
/** how far away the search says it is, in meters */
const SEARCHED_DISTANCE = 400

/** stations sit on the routes; the label goes beside the dot or centered above it */
const STATIONS: { place: Place; x: number; y: number; label: 'right' | 'left' | 'above' }[] = [
  { place: 'central', x: 150, y: 150, label: 'right' },
  { place: 'market', x: 100, y: 72, label: 'left' },
  { place: 'fair', x: 236, y: 152, label: 'above' },
]

function labelAt(s: (typeof STATIONS)[number]) {
  if (s.label === 'right') return { x: s.x + 9, y: s.y + 15, anchor: 'start' }
  if (s.label === 'left') return { x: s.x - 9, y: s.y + 15, anchor: 'end' }
  return { x: s.x, y: s.y - 11, anchor: 'middle' }
}

const style = (v: Vehicle) => MODE_STYLE[ROUTES[v.route].mode]

const selected = ref<number | null>(null)
const solved = ref(false)
const sel = computed(() => (selected.value === null ? null : VEHICLES[selected.value]))
const place = (p: Place) => t(`onboarding.places.${p}`)

const great = useCelebration()
const bubble = computed(() => {
  if (solved.value) return great.shown.value ? t('onboarding.great') : null
  // while typing and with the results open, the finger on the result says enough
  return search.value === 'idle' ? t('onboarding.find.hint') : null
})

function select(i: number) {
  closeSearch()
  selected.value = selected.value === i ? null : i
  if (solved.value || selected.value === null) return
  solved.value = true
  great.celebrate()
  emit('done')
}

// ---- the search bar: a tap types the line in, then its result shows up ----
const search = ref<'idle' | 'typing' | 'results'>('idle')
const query = ref('')
let typing: ReturnType<typeof setTimeout> | undefined

function startSearch() {
  if (search.value !== 'idle') return
  selected.value = null
  search.value = 'typing'
  query.value = ''
  if (reducedMotion()) {
    query.value = QUERY
    search.value = 'results'
    return
  }
  const type = () => {
    query.value = QUERY.slice(0, query.value.length + 1)
    if (query.value.length < QUERY.length) typing = setTimeout(type, 200)
    else typing = setTimeout(() => (search.value = 'results'), 300)
  }
  typing = setTimeout(type, 250)
}

function closeSearch() {
  clearTimeout(typing)
  search.value = 'idle'
  query.value = ''
}

// ---- driving ----
/** by index (a ref array in v-for does not promise the order) */
const routeEls: SVGPathElement[] = []
const vehicleEls: SVGGElement[] = []
let lengths: number[] = []
let frame = 0
let elapsed = 0
let last = 0

function drive(seconds: number) {
  if (lengths.length !== ROUTES.length) lengths = ROUTES.map((_, i) => routeEls[i]?.getTotalLength() ?? 0)
  VEHICLES.forEach((v, i) => {
    const path = routeEls[v.route]
    const el = vehicleEls[i]
    if (!path || !el) return
    let share: number
    if (v.shuttle) {
      const [from, to] = v.shuttle
      const phase = (v.offset + seconds * v.speed) % 2
      const k = phase < 1 ? phase : 2 - phase
      const eased = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2
      share = from + (to - from) * eased
    } else share = (((v.offset + seconds * v.speed) % 1) + 1) % 1
    const p = path.getPointAtLength(share * lengths[v.route])
    el.setAttribute('transform', `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`)
  })
}

function tick(now: number) {
  // a long pause (tab in the background) does not make the vehicles jump
  elapsed += Math.min(100, now - last) / 1000
  last = now
  drive(elapsed)
  frame = requestAnimationFrame(tick)
}

function run() {
  cancelAnimationFrame(frame)
  drive(elapsed)
  if (reducedMotion()) return
  last = performance.now()
  frame = requestAnimationFrame(tick)
}

watch(
  () => props.active,
  (active) => {
    if (!active) {
      cancelAnimationFrame(frame)
      clearTimeout(typing)
      return
    }
    // a fresh try each time the slide comes back
    selected.value = null
    solved.value = false
    closeSearch()
    great.reset()
    run()
  },
  { flush: 'post' },
)

// before the slide is active, the vehicles already stand on their routes
onMounted(() => drive(elapsed))

onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  clearTimeout(typing)
})
</script>

<template>
  <div class="map-demo">
    <CoachBubble class="coach" :text="bubble" :success="solved" />

    <svg class="map" viewBox="0 0 300 300" preserveAspectRatio="xMidYMid meet" @click="closeSearch">
      <!-- land, parks, river, streets -->
      <rect x="-300" y="-300" width="900" height="900" style="fill: var(--map-land)" />
      <path d="M-200 -200 H70 C90 0 70 36 34 40 S-60 50 -200 30 Z" style="fill: var(--map-park)" />
      <path d="M200 500 C190 290 240 258 300 262 S420 250 500 260 V500 Z" style="fill: var(--map-park)" />
      <path class="river" d="M226 -200 C214 -40 200 40 222 80 S286 150 262 196 S186 260 204 500" />
      <g class="streets">
        <path d="M-200 60 L500 32" />
        <path d="M-200 232 L500 248" />
        <path d="M58 -200 L112 500" />
        <path d="M196 -200 L176 500" />
        <path d="M-200 120 C80 104 190 140 500 116" />
        <path d="M-200 -150 L180 500" />
      </g>

      <!-- routes -->
      <path
        v-for="(r, i) in ROUTES"
        :key="i"
        :ref="(el) => (routeEls[i] = el as SVGPathElement)"
        class="route"
        :class="{ on: sel?.route === i }"
        :d="r.d"
        :stroke="MODE_STYLE[r.mode].color"
      />

      <!-- stations -->
      <g v-for="s in STATIONS" :key="s.place" class="station" :class="{ dim: sel }">
        <circle :cx="s.x" :cy="s.y" r="5" />
        <text :x="labelAt(s).x" :y="labelAt(s).y" :text-anchor="labelAt(s).anchor">{{ place(s.place) }}</text>
      </g>

      <!-- vehicles -->
      <g
        v-for="(v, i) in VEHICLES"
        :key="i"
        :ref="(el) => (vehicleEls[i] = el as SVGGElement)"
        class="vehicle"
        :class="{ sel: selected === i, dim: selected !== null && selected !== i }"
        role="button"
        tabindex="0"
        :aria-label="t('onboarding.find.vehicle', { line: v.line, place: place(v.to) })"
        :aria-pressed="selected === i"
        @click.stop="select(i)"
        @keydown.enter.prevent="select(i)"
        @keydown.space.prevent="select(i)"
      >
        <rect class="hit" x="-26" y="-20" width="52" height="40" />
        <circle v-if="selected === i" class="halo" r="18" :fill="style(v).color" />
        <VehiclePill class="pill" :mode="ROUTES[v.route].mode" :line="v.line" />
      </g>
    </svg>

    <div class="search">
      <button class="field" :class="{ focused: search !== 'idle' }" type="button" :aria-label="t('search.label')" @click="startSearch">
        <Icon name="search" class="lead" />
        <span class="query" :class="{ empty: !query }">
          {{ query || t('search.placeholder') }}
        </span>
        <span v-if="search === 'typing'" class="caret" />
        <TapHint v-if="!solved && search === 'idle'" class="hint-search" />
      </button>

      <Transition name="drop">
        <div v-if="search === 'results'" class="results">
          <h3>{{ t('search.vehicles') }}</h3>
          <button class="row" type="button" @click="select(SEARCHED)">
            <LineBadge :mode="ROUTES[VEHICLES[SEARCHED].route].mode" :line="VEHICLES[SEARCHED].line" size="sm" />
            <span class="row-text">
              <span class="row-title">{{ place(VEHICLES[SEARCHED].to) }}</span>
              <span class="row-sub">
                {{ t('search.destination') }} · {{ t('common.away', { distance: formatDistance(SEARCHED_DISTANCE) }) }}
              </span>
            </span>
            <Icon name="chevron" class="chev" />
            <TapHint v-if="!solved" class="hint-row" />
          </button>
        </div>
      </Transition>
    </div>

    <Transition name="sheet">
      <div v-if="sel" class="sheet">
        <div class="head">
          <LineBadge :mode="ROUTES[sel.route].mode" :line="sel.line" />
          <div class="to">
            <span class="mode">{{ t(`modes.${ROUTES[sel.route].mode}`) }}</span>
            <strong>{{ place(sel.to) }}</strong>
          </div>
          <button class="x" type="button" :aria-label="t('common.close')" @click="selected = null"><Icon name="close" /></button>
        </div>
        <div class="chips">
          <DelayChip :delay="sel.delay" />
          <span class="estimated"><Icon name="pin" />{{ t('trip.position.estimated') }}</span>
        </div>
        <div class="next-stop">
          <span>{{ t('trip.nextStop') }}</span>
          <strong>{{ place(sel.next) }}</strong>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.map-demo {
  position: absolute;
  inset: 0;
  overflow: hidden;
}

.map {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  font-family: inherit;
}

.river {
  fill: none;
  stroke: var(--map-water);
  stroke-width: 16;
  stroke-linecap: round;
}

.streets path {
  fill: none;
  stroke: var(--map-street);
  stroke-width: 6;
  stroke-linecap: round;
}

.route {
  fill: none;
  stroke-width: 3;
  stroke-linecap: round;
  stroke-opacity: 0.4;
  transition:
    stroke-width 250ms ease,
    stroke-opacity 250ms ease;
}

.route.on {
  stroke-width: 5;
  stroke-opacity: 1;
}

.station circle {
  fill: var(--map-casing);
  stroke: var(--ink);
  stroke-width: 2.4;
}

.station text {
  font-size: 9.5px;
  font-weight: 600;
  fill: var(--ink-soft);
  paint-order: stroke;
  stroke: var(--map-land);
  stroke-width: 3px;
  stroke-linejoin: round;
}

.station,
.vehicle {
  transition: opacity 250ms ease;
}

.station.dim,
.vehicle.dim {
  opacity: 0.45;
}

.vehicle {
  cursor: pointer;
  outline: none;
}

.hit {
  fill: transparent;
}

.pill {
  transform-box: fill-box;
  transform-origin: center;
  transition: transform 300ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.vehicle.sel .pill {
  transform: scale(1.3);
}

.vehicle:focus-visible .pill {
  transform: scale(1.18);
}

.halo {
  opacity: 0.25;
  transform-box: fill-box;
  transform-origin: center;
  animation: halo 1.6s ease-out infinite;
}

/* ---- the search bar and its results ---- */
.map-demo > .coach {
  top: 64px;
}

.search {
  position: absolute;
  top: 10px;
  left: 10px;
  right: 10px;
  z-index: 9;
}

.field {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 46px;
  padding: 0 12px;
  border-radius: 14px;
  border: 1px solid var(--line);
  background: var(--surface);
  box-shadow: var(--shadow-float);
  color: var(--ink);
  font-size: 15px;
  font-weight: 500;
  text-align: left;
  transition: border-color 120ms ease;
}

.field.focused {
  border-color: var(--blue);
}

.lead {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

.query {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.query.empty {
  color: var(--ink-mute);
}

.caret {
  width: 2px;
  height: 20px;
  margin-left: -6px;
  flex-shrink: 0;
  border-radius: 1px;
  background: var(--blue);
  animation: caret 1s steps(1) infinite;
}

.hint-search {
  left: 72%;
  top: 58%;
}

.results {
  margin-top: 6px;
  padding: 6px;
  border-radius: 18px;
  border: 1px solid var(--line);
  background: var(--surface);
  box-shadow: var(--shadow-float);
}

.results h3 {
  margin: 4px 8px 2px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-mute);
}

.row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--ink);
  text-align: left;
}

.row:hover,
.row:focus-visible {
  background: var(--surface-soft);
  outline: none;
}

.row-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.row-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 600;
}

.row-sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-soft);
}

.chev {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

.hint-row {
  left: 46%;
  top: 60%;
}

.drop-enter-active {
  transition:
    transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity 160ms ease;
}

.drop-leave-active {
  transition: opacity 140ms ease;
}

.drop-enter-from {
  transform: translateY(-6px) scale(0.97);
  opacity: 0;
}

.drop-leave-to {
  opacity: 0;
}

/* ---- mini trip sheet ---- */
.sheet {
  position: absolute;
  left: 10px;
  right: 10px;
  bottom: 10px;
  z-index: 8;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 12px 12px 14px;
  border-radius: var(--radius);
  border: 1px solid var(--line);
  background: var(--surface);
  box-shadow: var(--shadow-float);
}

.head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.to {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}

.to .mode {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-mute);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.to strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 16px;
  font-weight: 700;
}

.x {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--ink-soft);
}

.x svg {
  width: 14px;
  height: 14px;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.estimated {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 9px 2px 6px;
  border: 2px dashed var(--line);
  border-radius: 999px;
  color: var(--ink-soft);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.estimated svg {
  width: 15px;
  height: 15px;
}

.next-stop {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 14px;
}

.next-stop span {
  color: var(--ink-mute);
  font-weight: 600;
}

.next-stop strong {
  font-weight: 700;
}

.sheet-enter-active {
  transition:
    transform 380ms cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity 200ms ease;
}

.sheet-leave-active {
  transition:
    transform 200ms ease,
    opacity 200ms ease;
}

.sheet-enter-from,
.sheet-leave-to {
  transform: translateY(110%);
  opacity: 0;
}

@keyframes caret {
  50% {
    opacity: 0;
  }
}

@keyframes halo {
  from {
    transform: scale(0.6);
    opacity: 0.45;
  }
  to {
    transform: scale(1.5);
    opacity: 0;
  }
}

</style>
