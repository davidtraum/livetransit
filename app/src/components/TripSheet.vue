<script setup lang="ts">
import type { TripStop } from '@shared/types'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { overlayInset } from '@/composables/useMap'
import { following, selectedId, trip, tripError, tripLoading, tripProgress } from '@/composables/useTrip'
import { getVehicle } from '@/composables/useVehicles'
import { delayMinutes, formatTime, serverNow } from '@/lib/clock'
import { MODE_STYLE, splitLineName } from '@/lib/theme'
import DelayChip from './DelayChip.vue'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'

const router = useRouter()
const sheet = ref<HTMLElement>()
const list = ref<HTMLElement>()
const expanded = ref(false)
const now = ref(serverNow())
const isDesktop = ref(window.matchMedia('(min-width: 768px)').matches)

const nowTimer = setInterval(() => (now.value = serverNow()), 5000)

/** Basic info from the map data, shown until the full trip arrives. */
const live = computed(() => (selectedId.value ? getVehicle(selectedId.value) : undefined))
const mode = computed(() => trip.value?.mode ?? live.value?.mode ?? 'regional')
const line = computed(() => trip.value?.line ?? live.value?.line ?? '…')
const accent = computed(() => ({ bg: MODE_STYLE[mode.value].color, edge: MODE_STYLE[mode.value].dark }))

const trainNumber = computed(() => splitLineName(line.value).number)

const progress = computed(() => (trip.value ? tripProgress(trip.value, now.value) : null))

const currentDelay = computed<number | null>(() => {
  const t = trip.value
  if (!t) return live.value?.delay ?? null
  if (!t.realtime) return null
  const p = progress.value
  const stop = t.stops[Math.min(p?.index ?? 0, t.stops.length - 1)]
  const actual = stop.arr ?? stop.dep
  const scheduled = stop.arr != null ? stop.scheduledArr : stop.scheduledDep
  return actual != null && scheduled != null ? actual - scheduled : null
})

const nextStop = computed<TripStop | null>(() => {
  const t = trip.value
  const p = progress.value
  if (!t || !p || p.finished) return null
  return t.stops[p.index] ?? null
})

function stopTimes(s: TripStop, i: number, last: number) {
  // show departure everywhere except at the final stop
  const useArr = i === last || s.dep == null
  const actual = useArr ? s.arr : s.dep
  const scheduled = useArr ? s.scheduledArr : s.scheduledDep
  const delay = trip.value?.realtime ? delayMinutes(actual, scheduled) : null
  return { scheduled: scheduled ?? actual, actual, delay }
}

function stopState(i: number): 'past' | 'current' | 'future' {
  const p = progress.value
  if (!p) return 'future'
  if (p.finished || i < p.index) return 'past'
  return i === p.index ? 'current' : 'future'
}

function close() {
  void router.push({ name: 'home' })
}

function toggleFollow() {
  following.value = !following.value
  if (following.value && !isDesktop.value) expanded.value = false
}

// --- drag the sheet up / down on phones ---
let dragStartY = 0
let dragging = false
const dragOffset = ref(0)

function onPointerDown(e: PointerEvent) {
  if (isDesktop.value) return
  dragging = true
  dragStartY = e.clientY
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}

function onPointerMove(e: PointerEvent) {
  if (!dragging) return
  dragOffset.value = e.clientY - dragStartY
}

function onPointerUp() {
  if (!dragging) return
  dragging = false
  const dy = dragOffset.value
  dragOffset.value = 0
  if (Math.abs(dy) < 6) expanded.value = !expanded.value
  else if (dy < -40) expanded.value = true
  else if (dy > 40) {
    if (expanded.value) expanded.value = false
    else if (dy > 110) close()
  }
}

// --- keep the map camera clear of the sheet ---
let observer: ResizeObserver | null = null
const media = window.matchMedia('(min-width: 768px)')
const onMedia = () => {
  isDesktop.value = media.matches
  reportInset()
}

function reportInset() {
  const el = sheet.value
  if (!el) return
  overlayInset.value = isDesktop.value
    ? { bottom: 0, left: el.offsetWidth + 16 }
    : { bottom: Math.min(el.offsetHeight, window.innerHeight * 0.5), left: 0 }
}

async function scrollToCurrent() {
  await nextTick()
  const el = list.value?.querySelector<HTMLElement>('.stop.current')
  // put the current stop at the top, the peeking sheet only shows a row or two
  if (el && list.value) list.value.scrollTop = el.offsetTop - 4
}

watch(
  () => trip.value?.id,
  (id) => id && scrollToCurrent(),
)
watch(expanded, (v) => v && scrollToCurrent())

onMounted(() => {
  observer = new ResizeObserver(reportInset)
  if (sheet.value) observer.observe(sheet.value)
  media.addEventListener('change', onMedia)
  reportInset()
})

onBeforeUnmount(() => {
  clearInterval(nowTimer)
  observer?.disconnect()
  media.removeEventListener('change', onMedia)
  overlayInset.value = { bottom: 0, left: 0 }
})
</script>

<template>
  <aside
    ref="sheet"
    class="sheet"
    :class="{ expanded: expanded || isDesktop, dragging: dragOffset !== 0 }"
    :style="dragOffset ? { transform: `translateY(${Math.max(-80, dragOffset)}px)` } : undefined"
    aria-label="Fahrzeugdetails"
  >
    <div class="grab" @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerUp" @pointercancel="onPointerUp">
      <span class="handle" />
      <header>
        <LineBadge :mode="mode" :line="line" size="lg" />
        <div class="title">
          <div class="headsign">
            <template v-if="trip?.headsign">→ {{ trip.headsign }}</template>
            <template v-else-if="tripLoading">Lade Fahrt …</template>
            <template v-else>{{ MODE_STYLE[mode].label }}</template>
          </div>
          <div class="sub">
            {{ MODE_STYLE[mode].label }}<template v-if="trainNumber"> {{ trainNumber }}</template>
            <template v-if="trip?.operator"> · {{ trip.operator }}</template>
          </div>
        </div>
        <button class="icon-btn close" type="button" aria-label="Schließen" @pointerdown.stop @click="close">
          <Icon name="close" />
        </button>
      </header>
    </div>

    <div class="status-row">
      <DelayChip :delay="currentDelay" :cancelled="trip?.cancelled" />
      <span v-if="nextStop" class="next">
        {{ progress?.atStop ? 'Hält in' : 'Nächster Halt' }}
        <b>{{ nextStop.name }}</b>
      </span>
      <span v-else-if="progress?.finished" class="next">Fahrt beendet</span>
    </div>

    <button class="btn follow" :class="following ? 'btn-blue' : 'btn-primary'" type="button" @click="toggleFollow">
      <Icon name="follow" class="follow-icon" />
      {{ following ? 'Verfolgung läuft' : 'Live verfolgen' }}
    </button>

    <p v-if="tripError && !trip" class="error">{{ tripError }}</p>

    <ol v-if="trip" ref="list" class="stops" :style="{ '--accent': accent.bg, '--accent-dark': accent.edge }">
      <li
        v-for="(s, i) in trip.stops"
        :key="`${i}-${s.id}`"
        class="stop"
        :class="[stopState(i), { cancelled: s.cancelled }]"
      >
        <span class="node" />
        <div class="stop-main">
          <span class="stop-name">{{ s.name }}</span>
          <span v-if="s.track" class="track">Gl. {{ s.track }}</span>
        </div>
        <div class="stop-time">
          <template v-for="t in [stopTimes(s, i, trip.stops.length - 1)]" :key="i">
            <span v-if="s.cancelled" class="rt late">entfällt</span>
            <template v-else-if="t.delay !== null && t.delay !== 0">
              <span class="sched strike">{{ formatTime(t.scheduled) }}</span>
              <span class="rt" :class="t.delay > 0 ? 'late' : 'early'">{{ formatTime(t.actual) }}</span>
            </template>
            <span v-else class="sched" :class="{ ontime: t.delay === 0 }">{{ formatTime(t.scheduled) }}</span>
          </template>
        </div>
      </li>
    </ol>
    <div v-else-if="tripLoading" class="skeleton">
      <span v-for="n in 4" :key="n" />
    </div>
  </aside>
</template>

<style scoped>
.sheet {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  /* above the map controls, below the search bar */
  z-index: 27;
  display: flex;
  flex-direction: column;
  max-height: 34%;
  padding: 0 16px calc(16px + var(--safe-bottom));
  border-radius: 26px 26px 0 0;
  border: 2px solid var(--line);
  border-bottom: 0;
  background: var(--surface);
  box-shadow: 0 -8px 30px rgba(0, 0, 0, 0.1);
  animation: sheet-in 220ms cubic-bezier(0.2, 0.9, 0.3, 1.2);
  transition:
    max-height 260ms cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 200ms ease;
}

.sheet.expanded {
  max-height: 78%;
}

.sheet.dragging {
  transition: none;
}

@keyframes sheet-in {
  from {
    transform: translateY(40px);
    opacity: 0;
  }
}

.grab {
  touch-action: none;
  cursor: grab;
}

.handle {
  display: block;
  width: 44px;
  height: 5px;
  margin: 10px auto 6px;
  border-radius: 999px;
  background: var(--line);
}

header {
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
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  font-size: 19px;
  font-weight: 900;
  line-height: 1.2;
}

.sub {
  margin-top: 2px;
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-soft);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.close {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
}

.close svg {
  width: 20px;
  height: 20px;
}

.status-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
  min-width: 0;
}

.next {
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

.follow {
  width: 100%;
  flex-shrink: 0;
}

.follow-icon {
  width: 20px;
  height: 20px;
}

.error {
  font-weight: 700;
  color: var(--red-dark);
}

/* ---- stop timeline ---- */
.stops {
  position: relative; /* offsetParent for scrolling to the current stop */
  list-style: none;
  margin: 14px -16px 0;
  padding: 4px 16px 8px;
  overflow-y: auto;
  overscroll-behavior: contain;
  flex: 1;
  min-height: 0;
}

.stop {
  position: relative;
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 52px;
  padding-left: 34px;
}

/* the path connecting the stops */
.stop::before {
  content: '';
  position: absolute;
  left: 11px;
  top: 0;
  bottom: 0;
  width: 6px;
  background: var(--accent);
}

.stop:first-child::before {
  top: 50%;
}

.stop:last-child::before {
  bottom: 50%;
}

.stop.past::before {
  background: var(--line);
}

/* travelled part above the current stop, the way ahead below it */
.stop.current::before {
  background: linear-gradient(var(--line) 0 50%, var(--accent) 50% 100%);
}

.node {
  position: absolute;
  left: 4px;
  top: 50%;
  width: 20px;
  height: 20px;
  margin-top: -10px;
  border-radius: 50%;
  background: var(--surface);
  border: 4px solid var(--accent);
  z-index: 1;
}

.stop.past .node {
  border-color: var(--line);
  background: var(--line);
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

@keyframes ripple {
  from {
    transform: scale(0.6);
    opacity: 0.6;
  }
  to {
    transform: scale(1.3);
    opacity: 0;
  }
}

.stop-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.stop-name {
  font-weight: 800;
  font-size: 15px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.stop.past .stop-name {
  color: var(--ink-mute);
  font-weight: 700;
}

.stop.current .stop-name {
  font-size: 16px;
  font-weight: 900;
}

.stop.cancelled .stop-name {
  text-decoration: line-through;
  color: var(--ink-mute);
}

.track {
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-soft);
}

.stop-time {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-variant-numeric: tabular-nums;
  font-weight: 800;
  font-size: 15px;
}

.stop.past .stop-time {
  color: var(--ink-mute);
}

.sched.strike {
  font-size: 12px;
  color: var(--ink-mute);
  text-decoration: line-through;
}

.sched.ontime {
  color: var(--green-dark);
}

.stop.past .sched.ontime {
  color: inherit;
}

.rt.late {
  color: var(--red);
}

.rt.early {
  color: var(--blue-dark);
}

.skeleton {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 18px;
}

.skeleton span {
  height: 18px;
  border-radius: 8px;
  background: linear-gradient(90deg, var(--surface-soft), var(--line), var(--surface-soft));
  background-size: 200% 100%;
  animation: shimmer 1.2s linear infinite;
}

@keyframes shimmer {
  to {
    background-position: -200% 0;
  }
}

/* ---- tablets & desktop: floating side panel ---- */
@media (min-width: 768px) {
  .sheet,
  .sheet.expanded {
    top: calc(var(--safe-top) + 84px);
    left: calc(var(--safe-left) + 16px);
    right: auto;
    bottom: 16px;
    width: 380px;
    max-height: none;
    padding-bottom: 16px;
    border-radius: var(--radius-lg);
    border-bottom: 2px solid var(--line);
    box-shadow: var(--shadow-float);
    animation: pop-in 180ms ease-out;
  }

  .handle {
    visibility: hidden;
    height: 0;
    margin: 6px 0 0;
  }

  .grab {
    cursor: default;
  }
}
</style>
