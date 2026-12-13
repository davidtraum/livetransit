<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { intlLocale } from '@/i18n'
import { formatTime } from '@/lib/clock'
import { MODE_STYLE } from '@/lib/theme'
import Icon from '../Icon.vue'
import LineBadge from '../LineBadge.vue'
import CoachBubble from './CoachBubble.vue'
import TapHint from './TapHint.vue'
import { reducedMotion, useCelebration, type Place } from './demo'

/**
 * Live updates for the trip you are on: the lock screen with a notification
 * that keeps itself up to date while the train goes on – next stop, a new
 * delay, a track change, almost there. A tap opens it up with the stops ahead.
 */
const props = defineProps<{ active: boolean }>()
const emit = defineEmits<{ done: [] }>()
const { t } = useI18n()

interface LiveStop {
  place: Place
  /** minutes from now, by the timetable */
  in: number
  track: string
  /** where it sits on the progress bar, 0–1 */
  at: number
}

const STOPS: LiveStop[] = [
  { place: 'oldTown', in: -3, track: '2', at: 0 },
  { place: 'fair', in: 3, track: '1', at: 0.45 },
  { place: 'central', in: 9, track: '3', at: 1 },
]
/** you get off at the last one */
const ALIGHT = STOPS.length - 1
const MODE = 'regional'
const LINE = 'RE5'

type Update = 'next' | 'delay' | 'stop' | 'track' | 'arriving'

interface Frame {
  update: Update
  /** where the train is on the bar, 0–1 */
  progress: number
  /** minutes late */
  delay: number
  /** the track it now arrives on where you get off, if it changed */
  track: string | null
}

/** one after the other, then from the start again */
const FRAMES: Frame[] = [
  { update: 'next', progress: 0.12, delay: 0, track: null },
  { update: 'delay', progress: 0.3, delay: 4, track: null },
  { update: 'stop', progress: 0.45, delay: 4, track: null },
  { update: 'track', progress: 0.68, delay: 4, track: '5' },
  { update: 'arriving', progress: 0.93, delay: 4, track: '5' },
]
const STEP_MS = 2600
/** with less motion asked for, the notification stays at the most telling update */
const STILL = 3

const index = ref(0)
/** the jump from the last update back to the first one is not animated */
const instant = ref(false)
const frame = computed(() => FRAMES[index.value])
const place = (p: Place) => t(`onboarding.places.${p}`)
const track = (s: LiveStop, k: number) => (k === ALIGHT && frame.value.track) || s.track

const updateText = computed(() => {
  const f = frame.value
  const next = STOPS[1]
  const mine = STOPS[ALIGHT]
  switch (f.update) {
    case 'next':
      return t('onboarding.live.updates.next', { stop: place(next.place), track: t('common.track', { track: next.track }) })
    case 'delay':
      return t('onboarding.live.updates.delay', { n: f.delay })
    case 'stop':
      return t('onboarding.live.updates.stop', { stop: place(next.place) })
    case 'track':
      return t('onboarding.live.updates.track', { stop: place(mine.place), track: t('common.track', { track: f.track }) })
    case 'arriving':
      return t('onboarding.live.updates.arriving', { stop: place(mine.place) })
  }
})

// ---- times ----
const now = ref(0)
const sched = (s: LiveStop) => now.value + s.in * 60
const actual = (s: LiveStop) => sched(s) + frame.value.delay * 60
const clock = computed(() => formatTime(now.value))
const date = computed(() =>
  new Date(now.value * 1000).toLocaleDateString(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' }),
)

// ---- opening it up ----
const expanded = ref(false)
const tried = ref(false)
const great = useCelebration()
const bubble = computed(() => {
  if (!tried.value) return t('onboarding.live.hint')
  return great.shown.value ? t('onboarding.great') : null
})

function toggle() {
  expanded.value = !expanded.value
  if (tried.value) return
  tried.value = true
  great.celebrate()
  emit('done')
}

// ---- the updates coming in ----
let timer: ReturnType<typeof setInterval> | undefined

watch(
  () => props.active,
  (active) => {
    clearInterval(timer)
    if (!active) return
    now.value = Math.floor(Date.now() / 60_000) * 60
    expanded.value = false
    tried.value = false
    great.reset()
    instant.value = true
    if (reducedMotion()) {
      index.value = STILL
      return
    }
    index.value = 0
    timer = setInterval(() => {
      const next = (index.value + 1) % FRAMES.length
      instant.value = next === 0
      index.value = next
    }, STEP_MS)
  },
  { immediate: true },
)

onBeforeUnmount(() => clearInterval(timer))

// ---- a phone screen in small: scaled down on short stages, so the notification fits ----
const MIN_WIDTH = 330
const MIN_HEIGHT = 400
const root = ref<HTMLElement>()
const size = ref({ width: 360, height: 420 })
const scale = computed(() => Math.min(1, size.value.width / MIN_WIDTH, size.value.height / MIN_HEIGHT))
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
  <div ref="root" class="live-demo">
    <CoachBubble :text="bubble" :success="tried" />

    <div class="screen" :class="{ open: expanded }" :style="screenStyle">
      <div class="clock" aria-hidden="true">{{ clock }}</div>
      <div class="date" aria-hidden="true">{{ date }}</div>

      <div
        class="card"
        :class="{ open: expanded }"
        role="button"
        tabindex="0"
        :aria-expanded="expanded"
        @click="toggle"
        @keydown.enter.prevent="toggle"
        @keydown.space.prevent="toggle"
      >
        <div class="app">
          <svg class="app-icon" viewBox="0 0 64 64" aria-hidden="true">
            <rect x="4" y="8" width="56" height="50" rx="16" fill="#58A700" />
            <rect x="4" y="4" width="56" height="50" rx="16" fill="#58CC02" />
            <rect x="17" y="15" width="30" height="24" rx="7" fill="#fff" />
            <rect x="21" y="19" width="22" height="9" rx="3" fill="#58CC02" />
            <circle cx="24" cy="34" r="2.5" fill="#58CC02" />
            <circle cx="40" cy="34" r="2.5" fill="#58CC02" />
            <path d="M22 42 l-4 7 M42 42 l4 7" stroke="#fff" stroke-width="4" stroke-linecap="round" />
          </svg>
          <span class="app-name">livetransit</span>
          <span class="when">· {{ t('onboarding.live.now') }}</span>
          <Icon name="chevron" class="expand" />
        </div>

        <div class="main">
          <LineBadge :mode="MODE" :line="LINE" />
          <div class="headsign">→ {{ place(STOPS[ALIGHT].place) }}</div>
          <div class="arrival">
            <span v-if="frame.delay" class="sched">{{ formatTime(sched(STOPS[ALIGHT])) }}</span>
            <Transition name="flip" mode="out-in">
              <span :key="actual(STOPS[ALIGHT])" class="rt" :class="{ late: frame.delay }">{{ formatTime(actual(STOPS[ALIGHT])) }}</span>
            </Transition>
          </div>
        </div>

        <Transition name="flip" mode="out-in">
          <div :key="frame.update" class="update" :class="`is-${frame.update}`">
            <span class="dot" />
            <span class="update-text">{{ updateText }}</span>
          </div>
        </Transition>

        <div class="bar" :class="{ instant }" :style="{ '--accent': MODE_STYLE[MODE].color, '--progress': frame.progress }">
          <span class="rail" />
          <span class="done" />
          <span
            v-for="(s, k) in STOPS"
            :key="s.place"
            class="node"
            :class="{ passed: s.at <= frame.progress, alight: k === ALIGHT }"
            :style="{ left: `${s.at * 100}%` }"
          />
          <span class="train" />
        </div>
        <div class="labels" aria-hidden="true">
          <span v-for="s in STOPS" :key="s.place">{{ place(s.place) }}</span>
        </div>

        <div class="more">
          <div class="more-inner">
            <ol class="stops">
              <li
                v-for="(s, k) in STOPS"
                v-show="k > 0"
                :key="s.place"
                class="stop"
                :class="{ passed: s.at < frame.progress }"
              >
                <span class="stop-main">
                  <span class="stop-name">{{ place(s.place) }}</span>
                  <span class="stop-track">
                    <span v-if="k === ALIGHT" class="alight-tag">{{ t('trip.alight') }}</span>
                    <span :class="{ changed: k === ALIGHT && frame.track }">{{ t('common.track', { track: track(s, k) }) }}</span>
                  </span>
                </span>
                <span class="stop-time">
                  <span v-if="frame.delay" class="sched">{{ formatTime(sched(s)) }}</span>
                  <span class="rt" :class="{ late: frame.delay }">{{ formatTime(actual(s)) }}</span>
                </span>
              </li>
            </ol>
            <div class="actions" aria-hidden="true">
              <span>{{ t('chat.open') }}</span>
              <span>{{ t('trip.checkOut') }}</span>
            </div>
          </div>
        </div>

        <TapHint v-if="!tried" class="hint-card" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.live-demo {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background:
    radial-gradient(120% 70% at 85% 110%, rgb(137 226 25 / 0.75), transparent 60%),
    radial-gradient(90% 60% at 0% 0%, rgb(28 176 246 / 0.9), transparent 70%),
    linear-gradient(170deg, #1f5aa6, #2b70c9 55%, #1899d6);
}

.screen {
  position: absolute;
  left: 0;
  top: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 56px 14px 14px;
  transform-origin: 0 0;
}

/* ---- the lock screen ---- */
.clock {
  color: #fff;
  transition: font-size 350ms cubic-bezier(0.22, 1, 0.36, 1);
  font-size: 58px;
  font-weight: 800;
  line-height: 1;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 2px 12px rgb(0 0 0 / 0.15);
}

.date {
  max-height: 24px;
  margin-top: 6px;
  overflow: hidden;
  color: rgb(255 255 255 / 0.9);
  font-size: 14px;
  font-weight: 800;
  transition:
    max-height 350ms ease,
    margin 350ms ease,
    opacity 250ms ease;
}

/* opened up, the notification needs the room: the clock gets small */
.screen.open .clock {
  font-size: 34px;
}

.screen.open .date {
  max-height: 0;
  margin-top: 0;
  opacity: 0;
}

/* ---- the notification ---- */
.card {
  position: relative;
  width: 100%;
  margin-top: 20px;
  padding: 10px 14px 12px;
  border-radius: 24px;
  background: rgb(255 255 255 / 0.96);
  box-shadow: 0 12px 30px rgb(0 0 0 / 0.22);
  color: var(--ink);
  cursor: pointer;
  outline: none;
  text-align: left;
  transition: transform 160ms ease;
}

.card:active {
  transform: scale(0.985);
}

.card:focus-visible {
  box-shadow:
    0 0 0 3px var(--blue-soft),
    0 12px 30px rgb(0 0 0 / 0.22);
}

.app {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 800;
  color: var(--ink-soft);
}

.app-icon {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}

.app-name {
  color: var(--ink);
}

.when {
  flex: 1;
}

.expand {
  width: 16px;
  height: 16px;
  color: var(--ink-mute);
  transform: rotate(90deg);
  transition: transform 300ms ease;
}

.open .expand {
  transform: rotate(-90deg);
}

.main {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
}

.headsign {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 16px;
  font-weight: 900;
  line-height: 1.25;
}

.update {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 20px;
  margin-top: 4px;
  font-size: 13px;
  font-weight: 800;
  color: var(--ink-soft);
}

.update-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.update .dot {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--blue);
}

.update.is-delay {
  color: var(--orange-dark);
}

.update.is-delay .dot {
  background: var(--orange);
}

.update.is-track {
  color: var(--red-dark);
}

.update.is-track .dot {
  background: var(--red);
}

.update.is-arriving {
  color: var(--green-dark);
}

.update.is-arriving .dot {
  background: var(--green);
  animation: blink 1s ease-in-out infinite;
}

.arrival {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.sched {
  font-size: 11px;
  font-weight: 800;
  color: var(--ink-mute);
  text-decoration: line-through;
}

.rt {
  font-size: 18px;
  font-weight: 900;
  color: var(--green-dark);
}

.rt.late {
  color: var(--red);
}

/* ---- where the train is between the stops ---- */
.bar {
  position: relative;
  height: 18px;
  margin: 12px 8px 0;
}

.rail,
.done {
  position: absolute;
  left: 0;
  top: 50%;
  height: 6px;
  margin-top: -3px;
  border-radius: 999px;
}

.rail {
  right: 0;
  background: var(--line);
}

.done {
  width: calc(var(--progress) * 100%);
  background: var(--accent);
  transition: width 2400ms linear;
}

.node {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  margin: -6px 0 0 -6px;
  border-radius: 50%;
  border: 3px solid var(--line-dark);
  background: #fff;
  transition: border-color 300ms ease;
}

.node.passed {
  border-color: var(--accent);
}

.node.alight {
  width: 16px;
  height: 16px;
  margin: -8px 0 0 -8px;
  border-color: var(--green);
  box-shadow: 0 0 0 3px var(--green-soft);
}

.train {
  position: absolute;
  top: 50%;
  left: calc(var(--progress) * 100%);
  width: 18px;
  height: 18px;
  margin: -9px 0 0 -9px;
  border-radius: 50%;
  border: 3px solid #fff;
  background: var(--accent);
  box-shadow: 0 2px 6px rgb(0 0 0 / 0.25);
  transition: left 2400ms linear;
}

.train::after {
  content: '';
  position: absolute;
  inset: -6px;
  border-radius: 50%;
  border: 2px solid var(--accent);
  animation: ripple 1.6s ease-out infinite;
}

.bar.instant .done,
.bar.instant .train {
  transition: none;
}

.labels {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-top: 4px;
  font-size: 11px;
  font-weight: 800;
  color: var(--ink-mute);
}

.labels span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.labels span:last-child {
  color: var(--green-dark);
}

/* ---- opened up: the stops ahead and what you can do ---- */
.more {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 350ms cubic-bezier(0.22, 1, 0.36, 1);
}

.open .more {
  grid-template-rows: 1fr;
}

.more-inner {
  min-height: 0;
  overflow: hidden;
}

.stops {
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
  border-top: 2px solid var(--line);
}

.stop {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 46px;
  border-bottom: 2px solid var(--line);
  transition: opacity 300ms ease;
}

.stop.passed {
  opacity: 0.45;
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
  font-size: 14px;
  font-weight: 900;
}

.stop-track {
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-soft);
}

.changed {
  color: var(--red-dark);
  font-weight: 900;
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
  font-variant-numeric: tabular-nums;
}

.stop-time .rt {
  font-size: 15px;
}

.actions {
  display: flex;
  gap: 18px;
  padding: 10px 4px 0;
  font-size: 13px;
  font-weight: 900;
  color: var(--blue-dark);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.hint-card {
  left: 70%;
  top: 40%;
}

/* ---- transitions ---- */
.flip-enter-active,
.flip-leave-active {
  transition:
    transform 180ms ease,
    opacity 180ms ease;
}

.flip-enter-from {
  transform: translateY(8px);
  opacity: 0;
}

.flip-leave-to {
  transform: translateY(-8px);
  opacity: 0;
}

@keyframes ripple {
  from {
    transform: scale(0.7);
    opacity: 0.7;
  }
  to {
    transform: scale(1.5);
    opacity: 0;
  }
}

@keyframes blink {
  50% {
    opacity: 0.3;
  }
}
</style>
