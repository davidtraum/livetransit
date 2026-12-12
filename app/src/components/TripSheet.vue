<script setup lang="ts">
import type { TripStop } from '@shared/types'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { isDesktop } from '@/composables/useLayout'
import { rememberStop } from '@/composables/useStops'
import { following, selectedId, selectedPosition, trip, tripError, tripLoading, tripProgress } from '@/composables/useTrip'
import { getVehicle } from '@/composables/useVehicles'
import { delayMinutes, formatTime, serverNow } from '@/lib/clock'
import { MODE_STYLE, splitLineName } from '@/lib/theme'
import DelayChip from './DelayChip.vue'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'
import MapSheet from './MapSheet.vue'

const router = useRouter()
const list = ref<HTMLElement>()
const expanded = ref(false)
const now = ref(serverNow())

const nowTimer = setInterval(() => (now.value = serverNow()), 5000)

/** km/h on the current hop, null while standing or when the timetable is too coarse to tell. */
const speed = ref<number | null>(null)
function updateSpeed() {
  const p = selectedPosition()
  speed.value = p?.moving && p.speed !== null ? Math.round(p.speed * 3.6) : null
}
// own, faster timer: the value jumps at every stop and should not lag behind the map
const speedTimer = setInterval(updateSpeed, 1000)
watch([selectedId, trip], updateSpeed, { immediate: true })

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

/** Opens the departure board of a stop on the route. */
function openStop(s: TripStop) {
  if (!s.id) return
  rememberStop({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, modes: [], importance: 0 })
  void router.push({ name: 'stop', params: { id: s.id } })
}

function close() {
  void router.push({ name: 'home' })
}

function toggleFollow() {
  following.value = !following.value
  if (following.value && !isDesktop.value) expanded.value = false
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

onBeforeUnmount(() => {
  clearInterval(nowTimer)
  clearInterval(speedTimer)
})
</script>

<template>
  <MapSheet v-model:expanded="expanded" label="Fahrzeugdetails" @close="close">
    <template #header>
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
    </template>

    <div class="status-row">
      <DelayChip :delay="currentDelay" :cancelled="trip?.cancelled" />
      <span v-if="speed !== null && !trip?.cancelled" class="speed" title="Durchschnitt bis zum nächsten Halt">
        {{ speed }} km/h
      </span>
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
        <component
          :is="s.id ? 'button' : 'div'"
          class="stop-link"
          v-bind="s.id ? { type: 'button', title: 'Abfahrten an diesem Halt' } : {}"
          @click="openStop(s)"
        >
          <span class="stop-main">
            <span class="stop-name">{{ s.name }}</span>
            <span v-if="s.track" class="track">Gl. {{ s.track }}</span>
          </span>
          <span class="stop-time">
            <template v-for="t in [stopTimes(s, i, trip.stops.length - 1)]" :key="i">
              <span v-if="s.cancelled" class="rt late">entfällt</span>
              <template v-else-if="t.delay !== null && t.delay !== 0">
                <span class="sched strike">{{ formatTime(t.scheduled) }}</span>
                <span class="rt" :class="t.delay > 0 ? 'late' : 'early'">{{ formatTime(t.actual) }}</span>
              </template>
              <span v-else class="sched" :class="{ ontime: t.delay === 0 }">{{ formatTime(t.scheduled) }}</span>
            </template>
          </span>
        </component>
      </li>
    </ol>
    <div v-else-if="tripLoading" class="skeleton">
      <span v-for="n in 4" :key="n" />
    </div>
  </MapSheet>
</template>

<style scoped>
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

.speed {
  flex-shrink: 0;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--surface-soft);
  font-size: 13px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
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

.stop-link {
  flex: 1;
  min-width: 0;
  align-self: stretch;
  display: flex;
  align-items: center;
  gap: 14px;
  margin: 2px 0;
  padding: 0 8px;
  border: 0;
  border-radius: 12px;
  background: none;
  color: inherit;
  text-align: left;
}

button.stop-link:hover,
button.stop-link:focus-visible {
  background: var(--surface-soft);
  outline: none;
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
</style>
