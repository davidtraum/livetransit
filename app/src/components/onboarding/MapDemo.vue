<script setup lang="ts">
import type { ModeGroup } from '@shared/types'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { MODE_STYLE } from '@/lib/theme'
import DelayChip from '../DelayChip.vue'
import Icon from '../Icon.vue'
import LineBadge from '../LineBadge.vue'
import CoachBubble from './CoachBubble.vue'
import { reducedMotion, useCelebration, type Place } from './demo'

/**
 * A small make-believe map: vehicles drive along their routes, one tap opens
 * a mini version of the trip sheet, like on the real map.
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
  { route: 3, line: 'RE5', to: 'central', next: 'fair', delay: 360, speed: 0.03, offset: 0.4 },
  { route: 0, line: 'S3', to: 'oldTown', next: 'central', delay: 60, speed: -0.022, offset: 0.68 },
]
/** the vehicle the finger points at: it shuttles in the middle of the map, so it never leaves */
const HINT = 1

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
const pillWidth = (line: string) => Math.max(26, line.length * 7.4 + 12)

const selected = ref<number | null>(null)
const solved = ref(false)
const sel = computed(() => (selected.value === null ? null : VEHICLES[selected.value]))
const place = (p: Place) => t(`onboarding.places.${p}`)

const great = useCelebration()
const bubble = computed(() => {
  if (!solved.value) return t('onboarding.map.hint')
  return great.shown.value ? t('onboarding.great') : null
})

function select(i: number) {
  selected.value = selected.value === i ? null : i
  if (solved.value || selected.value === null) return
  solved.value = true
  great.celebrate()
  emit('done')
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
      return
    }
    // a fresh try each time the slide comes back
    selected.value = null
    solved.value = false
    great.reset()
    run()
  },
  { flush: 'post' },
)

// before the slide is active, the vehicles already stand on their routes
onMounted(() => drive(elapsed))

onBeforeUnmount(() => cancelAnimationFrame(frame))
</script>

<template>
  <div class="map-demo">
    <CoachBubble :text="bubble" :success="solved" />

    <svg class="map" viewBox="0 0 300 300" preserveAspectRatio="xMidYMid meet">
      <!-- land, parks, river, streets -->
      <rect x="-300" y="-300" width="900" height="900" fill="#f6f5f1" />
      <path d="M-200 -200 H70 C90 0 70 36 34 40 S-60 50 -200 30 Z" fill="#dff0d4" />
      <path d="M200 500 C190 290 240 258 300 262 S420 250 500 260 V500 Z" fill="#dff0d4" />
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
        :aria-label="t('onboarding.map.vehicle', { line: v.line, place: place(v.to) })"
        :aria-pressed="selected === i"
        @click="select(i)"
        @keydown.enter.prevent="select(i)"
        @keydown.space.prevent="select(i)"
      >
        <rect class="hit" x="-26" y="-20" width="52" height="40" />
        <circle v-if="selected === i" class="halo" r="18" :fill="style(v).color" />
        <g class="pill">
          <rect :x="-pillWidth(v.line) / 2 - 2" y="-12" :width="pillWidth(v.line) + 4" height="27" rx="9" fill="#fff" />
          <rect :x="-pillWidth(v.line) / 2" y="-7" :width="pillWidth(v.line)" height="20" rx="7" :fill="style(v).dark" />
          <rect :x="-pillWidth(v.line) / 2" y="-10" :width="pillWidth(v.line)" height="20" rx="7" :fill="style(v).color" />
          <text y="0.5" dy="0.35em" text-anchor="middle" :fill="style(v).text">{{ v.line }}</text>
        </g>
        <!-- the finger rides along with its vehicle -->
        <g v-if="i === HINT && !solved" class="tap" aria-hidden="true">
          <circle class="tap-ring" r="16" />
          <g class="tap-hand">
            <g transform="translate(2 4) rotate(-14) translate(-14 -2.5)">
              <path
                d="M11 5.5a3 3 0 0 1 6 0V16l2.6-.3a2.5 2.5 0 0 1 2.8 2.1l2.3-.2a2.5 2.5 0 0 1 2.7 2.3v.4l.6-.1a2.4 2.4 0 0 1 2.7 2.4v5c0 5.3-3.6 9.4-8.8 9.4h-4.3a7 7 0 0 1-5.6-2.8l-6.3-8.3a2.5 2.5 0 0 1 3.9-3.2L11 25V5.5Z"
              />
              <path class="crease" d="M17 16v5M22.4 17.8V22M27 20.4v2.8" />
            </g>
          </g>
        </g>
      </g>
    </svg>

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
  stroke: #cfe7f6;
  stroke-width: 16;
  stroke-linecap: round;
}

.streets path {
  fill: none;
  stroke: #fff;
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
  fill: #fff;
  stroke: var(--ink);
  stroke-width: 2.4;
}

.station text {
  font-size: 9.5px;
  font-weight: 800;
  fill: var(--ink-soft);
  paint-order: stroke;
  stroke: #f6f5f1;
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
  transition: transform 300ms cubic-bezier(0.34, 1.56, 0.64, 1);
  filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.18));
}

.vehicle.sel .pill {
  transform: scale(1.3);
}

.vehicle:focus-visible .pill {
  transform: scale(1.18);
}

.pill text {
  font-size: 11.5px;
  font-weight: 900;
}

.halo {
  opacity: 0.25;
  transform-box: fill-box;
  transform-origin: center;
  animation: halo 1.6s ease-out infinite;
}

.tap {
  pointer-events: none;
}

.tap-ring {
  fill: color-mix(in srgb, var(--blue) 25%, transparent);
  stroke: var(--blue);
  stroke-width: 3;
  opacity: 0;
  transform-box: fill-box;
  transform-origin: center;
  animation: tap-ring 1.8s ease-out infinite;
}

.tap-hand {
  animation: tap-hand 1.8s ease-in-out infinite;
  filter: drop-shadow(0 3px 4px rgba(0, 0, 0, 0.22));
}

.tap-hand path {
  fill: #fff;
  stroke: var(--ink);
  stroke-width: 2.2;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.tap-hand .crease {
  fill: none;
  stroke-width: 1.6;
  stroke: var(--ink-soft);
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
  border: 2px solid var(--line);
  border-bottom-width: 4px;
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
  font-weight: 800;
  color: var(--ink-mute);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.to strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 16px;
  font-weight: 900;
}

.x {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  padding: 0;
  border-radius: 50%;
  border: 2px solid var(--line);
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
  font-weight: 800;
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
  font-weight: 800;
}

.next-stop strong {
  font-weight: 900;
}

.sheet-enter-active {
  transition:
    transform 380ms cubic-bezier(0.34, 1.4, 0.64, 1),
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

@keyframes tap-hand {
  0% {
    transform: translate(10px, 14px);
    opacity: 0;
  }
  18% {
    opacity: 1;
  }
  34%,
  54% {
    transform: translate(0, 0);
  }
  42% {
    transform: translate(0, 2px);
  }
  82% {
    transform: translate(0, 0);
    opacity: 1;
  }
  100% {
    transform: translate(10px, 14px);
    opacity: 0;
  }
}

@keyframes tap-ring {
  0%,
  40% {
    transform: scale(0.3);
    opacity: 0;
  }
  44% {
    opacity: 0.9;
  }
  85%,
  100% {
    transform: scale(1.5);
    opacity: 0;
  }
}
</style>
