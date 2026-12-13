<script setup lang="ts">
import type { ModeGroup } from '@shared/types'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatDistance, modeLabel } from '@/i18n'
import { formatTime } from '@/lib/clock'
import { MODE_STYLE } from '@/lib/theme'
import DelayChip from '../DelayChip.vue'
import Icon from '../Icon.vue'
import LineBadge from '../LineBadge.vue'
import CoachBubble from './CoachBubble.vue'
import TapHint from './TapHint.vue'
import VehiclePill from './VehiclePill.vue'
import { useCelebration, type Place } from './demo'

/**
 * The check-in as the app does it, in small: "Check in now" on the map, the
 * vehicles nearby, the trip sheet with "Check in", where to get off, and then
 * the trip sheet while sharing (GPS badge, check-out, the check-in card).
 * The vehicle jumps onto your own position, which is what the GPS does.
 */
const props = defineProps<{ active: boolean }>()
const emit = defineEmits<{ done: [] }>()
const { t } = useI18n()

interface DemoStop {
  place: Place
  track: string | null
  /** minutes from now, by the timetable */
  in: number
}

interface DemoVehicle {
  mode: ModeGroup
  line: string
  to: Place
  /** seconds, null = timetable only */
  delay: number | null
  /** to you, as the list of vehicles nearby shows it */
  distance: number
  /** where it is on the map, in px from the top center of the screen */
  at: [number, number]
  /** its route, drawn while its trip is open */
  route: string
  /** the stop it has left, the next one and two more */
  stops: DemoStop[]
}

/** your own position, in px from the top center of the screen; the S3 runs right past it */
const ME: [number, number] = [0, 86]

const VEHICLES: DemoVehicle[] = [
  {
    mode: 'suburban',
    line: 'S3',
    to: 'airport',
    delay: 0,
    distance: 90,
    at: [-34, 101],
    route: 'M-260 200 Q-120 140 0 86 T260 -30',
    stops: [
      { place: 'oldTown', track: '2', in: -2 },
      { place: 'central', track: '4', in: 3 },
      { place: 'fair', track: '1', in: 8 },
      { place: 'airport', track: '2', in: 16 },
    ],
  },
  {
    mode: 'tram',
    line: '12',
    to: 'central',
    delay: 120,
    distance: 350,
    at: [66, 64],
    route: 'M-20 -80 Q40 10 66 64 T150 280',
    stops: [
      { place: 'university', track: null, in: -1 },
      { place: 'market', track: null, in: 2 },
      { place: 'oldTown', track: null, in: 5 },
      { place: 'central', track: null, in: 9 },
    ],
  },
  {
    mode: 'bus',
    line: '42',
    to: 'university',
    delay: null,
    distance: 600,
    at: [-108, 60],
    route: 'M-320 30 Q-210 80 -108 60 T120 30',
    stops: [
      { place: 'market', track: null, in: -3 },
      { place: 'oldTown', track: null, in: 1 },
      { place: 'fair', track: null, in: 6 },
      { place: 'university', track: null, in: 12 },
    ],
  },
]
/** where the finger suggests getting off: the stop after the next one */
const SUGGESTED = 2

type Phase = 'map' | 'nearby' | 'trip' | 'alight' | 'sharing'
const phase = ref<Phase>('map')
const chosenIndex = ref<number | null>(null)
const alight = ref<number | null>(null)
const following = ref(false)

const chosen = computed(() => (chosenIndex.value === null ? null : VEHICLES[chosenIndex.value]))
const sharing = computed(() => phase.value === 'sharing')
const tripOpen = computed(() => phase.value === 'trip' || phase.value === 'alight' || phase.value === 'sharing')
const place = (p: Place) => t(`onboarding.places.${p}`)
const color = (v: DemoVehicle) => MODE_STYLE[v.mode].color

const great = useCelebration()
const ended = useCelebration()
const bubble = computed(() => {
  switch (phase.value) {
    case 'map':
      return t('onboarding.checkin.hintNearby')
    case 'nearby':
      return t('onboarding.checkin.hintVehicle')
    case 'trip':
      return ended.shown.value ? t('checkin.end.user') : t('onboarding.checkin.hint')
    case 'sharing':
      return great.shown.value ? t('onboarding.great') : null
    default:
      // the sheet itself asks where you get off
      return null
  }
})

// ---- times, like the trip sheet shows them ----
const now = ref(0)
const at = (s: DemoStop) => now.value + s.in * 60
const actual = (s: DemoStop) => at(s) + (chosen.value?.delay ?? 0)
const delayMinutes = computed(() => {
  const d = chosen.value?.delay
  return d == null ? null : Math.round(d / 60)
})
const deadline = computed(() => {
  const v = chosen.value
  const stop = v && alight.value !== null ? v.stops[alight.value] : null
  // the check-in ends 20 minutes after arriving at the stop to get off at
  return stop ? actual(stop) + 20 * 60 : now.value
})

// ---- the steps ----
function choose(i: number) {
  chosenIndex.value = i
  phase.value = 'trip'
}

function onCheckinButton() {
  if (sharing.value) {
    alight.value = null
    phase.value = 'trip'
    ended.celebrate()
    return
  }
  ended.reset()
  phase.value = 'alight'
}

function pick(index: number) {
  alight.value = index
  phase.value = 'sharing'
  great.celebrate()
  emit('done')
}

function closeModal() {
  phase.value = phase.value === 'alight' ? 'trip' : 'map'
}

/** the chosen vehicle moves onto your position as soon as you share it */
function vehicleAt(i: number): [number, number] {
  return sharing.value && i === chosenIndex.value ? ME : VEHICLES[i].at
}

watch(
  () => props.active,
  (active) => {
    if (!active) return
    now.value = Math.floor(Date.now() / 60_000) * 60
    phase.value = 'map'
    chosenIndex.value = null
    alight.value = null
    following.value = false
    great.reset()
    ended.reset()
  },
  { immediate: true },
)

// ---- a phone screen in small: scaled down on short stages, so the sheets fit ----
/** a real phone is this wide: the sheets wrap their texts as they do in the app */
const MIN_WIDTH = 375
const MIN_HEIGHT = 395
const root = ref<HTMLElement>()
const size = ref({ width: 360, height: 420 })
const scale = computed(() => Math.min(1, size.value.width / MIN_WIDTH, size.value.height / MIN_HEIGHT))
const center = computed(() => size.value.width / scale.value / 2)
const screenStyle = computed(() => ({
  width: `${100 / scale.value}%`,
  height: `${100 / scale.value}%`,
  transform: `scale(${scale.value})`,
}))

let observer: ResizeObserver | undefined
onMounted(() => {
  if (!root.value || typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect
    if (width && height) size.value = { width, height }
  })
  observer.observe(root.value)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div ref="root" class="checkin-demo">
    <CoachBubble :text="bubble" :success="sharing" />

    <div class="screen" :style="screenStyle">
      <!-- the map: streets and water, then routes, you and the vehicles -->
      <svg class="map" viewBox="0 0 360 460" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
        <rect x="-300" y="-300" width="960" height="1060" fill="#f6f5f1" />
        <path d="M-200 -200 H96 C116 10 90 44 52 48 S-60 58 -200 40 Z" fill="#dff0d4" />
        <path d="M250 260 C240 200 300 190 560 196 V560 H250 Z" fill="#dff0d4" />
        <path class="river" d="M262 -200 C246 -10 232 50 258 100 S326 190 292 260 S230 380 246 700" />
        <g class="streets">
          <path d="M-200 64 L560 34" />
          <path d="M-200 236 L560 256" />
          <path d="M84 -200 L132 700" />
          <path d="M220 -200 L196 700" />
          <path d="M-200 150 C80 124 210 168 560 130" />
          <path d="M-200 -150 L190 700" />
          <path d="M-200 370 L560 330" />
        </g>
      </svg>

      <svg class="layer" aria-hidden="true">
        <g :transform="`translate(${center} 0)`">
          <Transition name="route">
            <path v-if="chosen && tripOpen" :key="chosen.line" class="route" :d="chosen.route" :stroke="color(chosen)" pathLength="1" />
          </Transition>

          <g class="me" :class="{ covered: sharing }">
            <circle class="accuracy" :cx="ME[0]" :cy="ME[1]" r="24" />
            <circle class="me-dot" :cx="ME[0]" :cy="ME[1]" r="8" />
          </g>

          <g
            v-for="(v, i) in VEHICLES"
            :key="v.line"
            class="vehicle"
            :class="{ dim: tripOpen && i !== chosenIndex }"
            :style="{ transform: `translate(${vehicleAt(i)[0]}px, ${vehicleAt(i)[1]}px)` }"
          >
            <circle v-if="sharing && i === chosenIndex" class="live" r="22" />
            <circle v-if="tripOpen && i === chosenIndex" class="pulse" r="14" :fill="color(v)" />
            <VehiclePill :mode="v.mode" :line="v.line" />
          </g>
        </g>
      </svg>

      <!-- 1: the button on the map -->
      <Transition name="fade">
        <button v-if="phase === 'map'" class="nearby-btn" type="button" @click="phase = 'nearby'">
          <Icon name="locate" />
          {{ t('nearby.button') }}
          <TapHint class="hint-nearby" />
        </button>
      </Transition>

      <Transition name="fade">
        <div v-if="phase === 'nearby' || phase === 'alight'" class="backdrop" @click="closeModal" />
      </Transition>

      <!-- 3 and 5: the trip sheet -->
      <Transition name="up">
        <section v-if="chosen && tripOpen" class="trip">
          <span class="handle" />
          <header class="trip-head">
            <LineBadge :mode="chosen.mode" :line="chosen.line" size="lg" />
            <div class="title">
              <div class="headsign">→ {{ place(chosen.to) }}</div>
              <div class="sub">{{ modeLabel(chosen.mode) }}</div>
            </div>
          </header>

          <div class="status-row">
            <DelayChip :delay="chosen.delay" />
            <span class="position-chip" :class="{ gps: sharing }">
              <Icon name="pin" class="position-icon" />
              <Transition name="flip" mode="out-in">
                <span :key="String(sharing)">{{ sharing ? t('trip.position.gps') : t('trip.position.estimated') }}</span>
              </Transition>
            </span>
            <span class="next">
              {{ t('trip.nextStop') }}
              <b>{{ place(chosen.stops[1].place) }}</b>
            </span>
          </div>

          <div class="actions">
            <button class="btn checkin-btn" :class="sharing ? 'on' : 'btn-primary'" type="button" @click="onCheckinButton">
              <Icon name="checkin" class="btn-icon" />
              <span class="checkin-label">{{ sharing ? t('trip.checkOut') : t('trip.checkIn') }}</span>
              <span class="riders">
                <Icon name="person" class="riders-icon" />
                {{ sharing ? 1 : 0 }}
              </span>
              <TapHint v-if="phase === 'trip'" class="hint-checkin" />
            </button>
            <button class="btn follow" :class="{ on: following }" type="button" :aria-pressed="following" @click="following = !following">
              <Icon name="follow" class="btn-icon" />
              <span>{{ following ? t('trip.followingShort') : t('trip.followShort') }}</span>
            </button>
          </div>

          <Transition name="card">
            <div v-if="sharing && alight !== null" class="checkin-card">
              <span class="beacon" />
              <span class="checkin-text">
                <b>{{ t('checkin.state.sharing') }}</b>
                <span>{{ t('trip.checkinInfo', { stop: place(chosen.stops[alight].place), time: formatTime(deadline) }) }}</span>
              </span>
              <span class="btn btn-blue chat-btn" aria-hidden="true">
                <Icon name="chat" class="btn-icon" />
                {{ t('chat.open') }}
              </span>
            </div>
          </Transition>

          <!-- the stop list starts at the next stop, like the peeking sheet in the app -->
          <ol class="stops" :style="{ '--accent': MODE_STYLE[chosen.mode].color, '--accent-dark': MODE_STYLE[chosen.mode].dark }">
            <li v-for="(s, k) in chosen.stops.slice(1)" :key="s.place" class="stop" :class="{ current: k === 0 }">
              <span class="node" />
              <span class="stop-link">
                <span class="stop-main">
                  <span class="stop-name">{{ place(s.place) }}</span>
                  <span v-if="s.track || (sharing && alight === k + 1)" class="track">
                    <span v-if="sharing && alight === k + 1" class="alight-tag">{{ t('trip.alight') }}</span>
                    <template v-if="s.track">{{ t('common.track', { track: s.track }) }}</template>
                  </span>
                </span>
                <span class="stop-time">
                  <template v-if="delayMinutes">
                    <span class="sched strike">{{ formatTime(at(s)) }}</span>
                    <span class="rt late">{{ formatTime(actual(s)) }}</span>
                  </template>
                  <span v-else class="sched" :class="{ ontime: delayMinutes === 0 }">{{ formatTime(at(s)) }}</span>
                </span>
              </span>
            </li>
          </ol>
        </section>
      </Transition>

      <!-- 2: vehicles nearby -->
      <Transition name="up">
        <section v-if="phase === 'nearby'" class="modal">
          <header class="modal-head">
            <h3>{{ t('nearby.button') }}</h3>
            <button class="close" type="button" :aria-label="t('common.close')" @click="closeModal"><Icon name="close" /></button>
          </header>
          <p class="hint">{{ t('nearby.hint') }}</p>
          <ul class="list">
            <li v-for="(v, i) in VEHICLES" :key="v.line">
              <button type="button" class="row" @click="choose(i)">
                <span class="line"><LineBadge :mode="v.mode" :line="v.line" size="sm" /></span>
                <span class="text">
                  <b>→ {{ place(v.to) }}</b>
                  <span class="meta"><DelayChip :delay="v.delay" /></span>
                </span>
                <span class="dist">{{ formatDistance(v.distance) }}</span>
                <Icon name="chevron" class="chev" />
                <TapHint v-if="i === 0" class="hint-row" />
              </button>
            </li>
          </ul>
        </section>
      </Transition>

      <!-- 4: where you get off -->
      <Transition name="up">
        <section v-if="phase === 'alight' && chosen" class="modal">
          <header class="modal-head">
            <LineBadge :mode="chosen.mode" :line="chosen.line" size="sm" />
            <h3>{{ t('trip.whereAlight') }}</h3>
            <button class="close" type="button" :aria-label="t('common.close')" @click="closeModal"><Icon name="close" /></button>
          </header>
          <p class="hint">{{ t('trip.pickHint') }}</p>
          <ol class="list alight-list">
            <li v-for="(s, k) in chosen.stops.slice(1)" :key="s.place">
              <button class="row" type="button" @click="pick(k + 1)">
                <span class="row-text">
                  <span class="stop-name">{{ place(s.place) }}</span>
                  <span v-if="s.track" class="track">{{ t('common.track', { track: s.track }) }}</span>
                </span>
                <span class="time">{{ formatTime(actual(s)) }}</span>
                <Icon name="chevron" class="chev" />
                <TapHint v-if="k + 1 === SUGGESTED" class="hint-row" />
              </button>
            </li>
          </ol>
          <button class="btn cancel" type="button" @click="closeModal">{{ t('common.cancel') }}</button>
        </section>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.checkin-demo {
  position: absolute;
  inset: 0;
  overflow: hidden;
}

.screen {
  position: absolute;
  left: 0;
  top: 0;
  overflow: hidden;
  transform-origin: 0 0;
}

/* ---- map ---- */
.map,
.layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.layer {
  overflow: visible;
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
  stroke-width: 5;
  stroke-linecap: round;
  stroke-dasharray: 1;
  stroke-dashoffset: 0;
}

.route-enter-active {
  transition: stroke-dashoffset 700ms ease;
}

.route-leave-active {
  transition: opacity 200ms ease;
}

.route-enter-from {
  stroke-dashoffset: 1;
}

.route-leave-to {
  opacity: 0;
}

.accuracy {
  fill: rgb(28 176 246 / 0.12);
  stroke: rgb(28 176 246 / 0.35);
  stroke-width: 1;
}

.me-dot {
  fill: var(--blue);
  stroke: #fff;
  stroke-width: 3;
}

.me {
  transition: opacity 400ms ease 500ms;
}

/* the vehicle sits on top of you now: the app hides your own dot below it */
.me.covered {
  opacity: 0;
}

.vehicle {
  transition:
    transform 900ms cubic-bezier(0.34, 1.3, 0.64, 1),
    opacity 250ms ease;
}

.vehicle.dim {
  opacity: 0.45;
}

.live {
  fill: rgb(88 204 2 / 0.3);
  stroke: var(--green);
  stroke-width: 2;
  animation: fade-in 400ms 600ms ease both;
}

.pulse {
  transform-box: fill-box;
  transform-origin: center;
  animation: pulse 2s ease-out infinite;
}

/* ---- "check in now" on the map ---- */
.nearby-btn {
  position: absolute;
  left: 50%;
  bottom: 14px;
  translate: -50% 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 16px 9px 12px;
  border-radius: 999px;
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-float);
  font-size: 14px;
  font-weight: 800;
  color: var(--ink);
  white-space: nowrap;
}

.nearby-btn svg {
  width: 18px;
  height: 18px;
  color: var(--blue);
}

.hint-nearby {
  left: 62%;
  top: 60%;
}

.backdrop {
  position: absolute;
  inset: 0;
  z-index: 3;
  background: rgba(0, 0, 0, 0.35);
}

/* ---- sheets from the bottom (vehicles nearby, where to get off) ---- */
.modal {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 4;
  display: flex;
  flex-direction: column;
  max-height: calc(100% - 58px);
  padding: 18px 16px 16px;
  overflow: hidden;
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  background: var(--surface);
  box-shadow: var(--shadow-float);
}

.modal-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 4px;
}

h3 {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 19px;
  font-weight: 900;
  color: var(--ink);
}

.close {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  padding: 0;
  border-radius: 50%;
  border: 2px solid var(--line);
  background: var(--surface);
  color: var(--ink-soft);
}

.close svg {
  width: 16px;
  height: 16px;
}

.hint {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
  color: var(--ink-soft);
}

.list {
  flex-shrink: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.list li + li {
  border-top: 2px solid var(--line);
}

.alight-list {
  margin: 0 -16px;
  padding: 0 16px;
  border-top: 2px solid var(--line);
  border-bottom: 2px solid var(--line);
}

.row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 52px;
  padding: 8px 2px;
  border: 0;
  background: none;
  color: inherit;
  text-align: left;
}

.row:hover {
  background: var(--surface-soft);
}

.line {
  display: flex;
  justify-content: center;
  width: 56px;
  flex-shrink: 0;
}

.text {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}

.text b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 800;
  color: var(--ink);
}

.meta {
  display: flex;
}

.dist,
.time {
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: var(--ink-soft);
}

.time {
  font-size: 15px;
  color: var(--ink);
}

.chev {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

.hint-row {
  left: 50%;
  top: 62%;
}

.row-text {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.cancel {
  flex-shrink: 0;
  margin-top: 12px;
}

/* ---- the trip sheet (MapSheet + TripSheet) ---- */
.trip {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  max-height: calc(100% - 112px);
  padding: 0 16px 16px;
  overflow: hidden;
  border-radius: 26px 26px 0 0;
  border: 2px solid var(--line);
  border-bottom: 0;
  background: var(--surface);
  box-shadow: 0 -8px 30px rgba(0, 0, 0, 0.1);
}

.handle {
  display: block;
  flex-shrink: 0;
  width: 44px;
  height: 5px;
  margin: 10px auto 6px;
  border-radius: 999px;
  background: var(--line);
}

.trip-head {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 6px 0 12px;
}

.title {
  flex: 1;
  min-width: 0;
}

.headsign {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 19px;
  font-weight: 900;
  line-height: 1.2;
}

.sub {
  margin-top: 2px;
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-soft);
}

.status-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin-bottom: 12px;
}

.position-chip {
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
  transition:
    background 300ms ease,
    border-color 300ms ease,
    color 300ms ease;
}

.position-icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}

.position-chip.gps {
  border-color: transparent;
  background: var(--green-soft);
  color: var(--green-dark);
  font-weight: 900;
  letter-spacing: 0.04em;
  animation: bump 500ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

.next {
  flex-basis: 100%;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-soft);
}

.next b {
  color: var(--ink);
  font-weight: 800;
}

.actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.actions .btn {
  padding: 0 10px;
  font-size: 14px;
  letter-spacing: 0.02em;
  gap: 6px;
  white-space: nowrap;
}

.checkin-btn {
  position: relative;
  flex: 1 0 auto;
}

.checkin-label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.checkin-btn.on {
  background: var(--red-soft);
  border-color: var(--red);
  color: var(--red-dark);
}

.riders {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-left: 2px;
  padding: 2px 8px 2px 6px;
  border-radius: 999px;
  background: rgb(255 255 255 / 0.25);
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0;
  font-variant-numeric: tabular-nums;
}

.checkin-btn.on .riders {
  background: rgb(255 255 255 / 0.7);
}

.riders-icon {
  width: 14px;
  height: 14px;
  stroke-width: 3;
}

.hint-checkin {
  left: 48%;
  top: 62%;
}

.actions .follow {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 13px;
  letter-spacing: 0;
}

.follow.on {
  border-color: var(--blue);
  color: var(--blue-dark);
  background: var(--blue-soft);
}

.btn-icon {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

.checkin-card {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 10px;
  padding: 10px 12px;
  flex-shrink: 0;
  border-radius: var(--radius);
  background: var(--green-soft);
}

.beacon {
  position: relative;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--green);
}

.beacon::after {
  content: '';
  position: absolute;
  inset: -5px;
  border-radius: 50%;
  border: 3px solid var(--green);
  animation: ripple 1.8s ease-out infinite;
}

.checkin-text {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-soft);
}

.checkin-text b {
  font-size: 15px;
  font-weight: 900;
  color: var(--ink);
}

.checkin-text span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-btn {
  flex-shrink: 0;
  min-height: 42px;
  padding: 0 12px;
  font-size: 13px;
  letter-spacing: 0.02em;
  gap: 6px;
}

.chat-btn .btn-icon {
  width: 18px;
  height: 18px;
}

/* ---- stop list ---- */
.stops {
  flex-shrink: 0;
  list-style: none;
  margin: 14px 0 0;
  padding: 4px 0 0;
}

.stop {
  position: relative;
  display: flex;
  align-items: center;
  min-height: 52px;
  padding-left: 34px;
}

.stop::before {
  content: '';
  position: absolute;
  left: 11px;
  top: 0;
  bottom: 0;
  width: 6px;
  background: var(--accent);
}

.stop:last-child::before {
  bottom: 50%;
}

.stop.current::before {
  background: linear-gradient(var(--line) 0 50%, var(--accent) 50% 100%);
}

.node {
  position: absolute;
  left: 4px;
  top: 50%;
  z-index: 1;
  width: 20px;
  height: 20px;
  margin-top: -10px;
  border-radius: 50%;
  border: 4px solid var(--accent);
  background: var(--surface);
}

.stop.current .node {
  left: 0;
  width: 28px;
  height: 28px;
  margin-top: -14px;
  border: 0;
  background: var(--accent);
  box-shadow:
    inset 0 -4px 0 var(--accent-dark),
    0 0 0 4px #fff;
}

.stop.current .node::after {
  content: '';
  position: absolute;
  inset: -8px;
  border-radius: 50%;
  border: 3px solid var(--accent);
  opacity: 0.5;
  animation: ripple 1.8s ease-out infinite;
}

.stop-link {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 0 8px;
}

.stop-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.stop-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 800;
}

.stop.current .stop-name {
  font-size: 16px;
  font-weight: 900;
}

.track {
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-soft);
}

.alight-tag {
  display: inline-block;
  margin-right: 6px;
  padding: 0 6px;
  border-radius: 6px;
  background: var(--green);
  color: #fff;
  font-weight: 900;
}

.stop-time {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-size: 15px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.sched.strike {
  font-size: 12px;
  color: var(--ink-mute);
  text-decoration: line-through;
}

.sched.ontime {
  color: var(--green-dark);
}

.rt.late {
  color: var(--red);
}

/* ---- transitions ---- */
.fade-enter-active,
.fade-leave-active {
  transition: opacity 200ms ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.up-enter-active {
  transition: transform 320ms cubic-bezier(0.2, 0.9, 0.3, 1.1);
}

.up-leave-active {
  transition: transform 220ms ease;
}

.up-enter-from,
.up-leave-to {
  transform: translateY(100%);
}

.card-enter-active {
  transition:
    opacity 300ms ease,
    transform 400ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

.card-enter-from {
  opacity: 0;
  transform: scale(0.9);
}

.flip-enter-active,
.flip-leave-active {
  transition:
    transform 160ms ease,
    opacity 160ms ease;
}

.flip-enter-from,
.flip-leave-to {
  transform: rotateX(90deg);
  opacity: 0;
}

@keyframes pulse {
  from {
    transform: scale(1);
    opacity: 0.4;
  }
  to {
    transform: scale(2.7);
    opacity: 0;
  }
}

@keyframes ripple {
  from {
    transform: scale(0.6);
    opacity: 0.7;
  }
  to {
    transform: scale(1.4);
    opacity: 0;
  }
}

@keyframes bump {
  0% {
    transform: scale(0.85);
  }
  60% {
    transform: scale(1.08);
  }
  100% {
    transform: none;
  }
}

@keyframes fade-in {
  from {
    opacity: 0;
  }
}
</style>
