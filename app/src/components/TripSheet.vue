<script setup lang="ts">
import { firstAlightIndex } from '@shared/checkin'
import type { TripStop } from '@shared/types'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { chatUnread } from '@/composables/useChat'
import { checkin, checkinState, checkinStateText, endCheckin, startCheckin } from '@/composables/useCheckin'
import { isDesktop } from '@/composables/useLayout'
import { rememberStop } from '@/composables/useStops'
import {
  following,
  selectedGps,
  selectedId,
  selectedPosition,
  trip,
  tripError,
  tripLoading,
  tripProgress,
} from '@/composables/useTrip'
import { getVehicle } from '@/composables/useVehicles'
import { modeLabel } from '@/i18n'
import { delayMinutes, formatTime, serverNow } from '@/lib/clock'
import { MODE_STYLE, splitLineName } from '@/lib/theme'
import DelayChip from './DelayChip.vue'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'
import MapSheet from './MapSheet.vue'

const { t } = useI18n()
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

/** People on board sharing their GPS: replaces the timetable position and delay. */
const gps = ref<{ lag: number | null; count: number } | null>(null)
function updateGps() {
  const g = selectedGps()
  gps.value = g ? { lag: g.lag, count: g.count } : null
}

// own, faster timer: the value jumps at every stop and should not lag behind the map
const speedTimer = setInterval(() => {
  updateSpeed()
  updateGps()
}, 1000)
watch([selectedId, trip], () => {
  updateSpeed()
  updateGps()
}, { immediate: true })

/** Basic info from the map data, shown until the full trip arrives. */
const live = computed(() => (selectedId.value ? getVehicle(selectedId.value) : undefined))
const mode = computed(() => trip.value?.mode ?? live.value?.mode ?? 'regional')
const line = computed(() => trip.value?.line ?? live.value?.line ?? '…')
const accent = computed(() => ({ bg: MODE_STYLE[mode.value].color, edge: MODE_STYLE[mode.value].dark }))

const trainNumber = computed(() => splitLineName(line.value).number)
/** Left out when it only repeats the vehicle class (the Wuppertal Schwebebahn is run by "Schwebebahn"). */
const operator = computed(() => {
  const o = trip.value?.operator
  return o && o.toLocaleLowerCase() !== modeLabel(mode.value).toLocaleLowerCase() ? o : null
})

/** Seconds the GPS shows the vehicle behind the data from the API. */
const gpsLag = computed(() => gps.value?.lag ?? null)

// with GPS on board, the stop list follows where the vehicle really is
const progress = computed(() => (trip.value ? tripProgress(trip.value, now.value - (gpsLag.value ?? 0)) : null))

const currentDelay = computed<number | null>(() => {
  const t = trip.value
  if (!t) return live.value?.delay ?? null
  const lag = gpsLag.value
  if (!t.realtime) return lag
  const p = progress.value
  const stop = t.stops[Math.min(p?.index ?? 0, t.stops.length - 1)]
  const actual = stop.arr ?? stop.dep
  const scheduled = stop.arr != null ? stop.scheduledArr : stop.scheduledDep
  return actual != null && scheduled != null ? actual - scheduled + (lag ?? 0) : lag
})

// ---- GPS check-in ----
/** People checked in on this vehicle right now (this device included). */
const riders = computed(() => gps.value?.count ?? 0)
const ridersTitle = computed(() => t('trip.riders', riders.value))
const picking = ref(false)
const checkedInHere = computed(() => !!checkin.value && checkin.value.tripId === selectedId.value)
/** a check-in on another vehicle; checking in here ends it (one vehicle per device) */
const otherCheckin = computed(() => (checkin.value && !checkedInHere.value ? checkin.value : null))

/** Stops still ahead of the vehicle that can be picked as alighting stop. */
const alightOptions = computed(() => {
  const t = trip.value
  const p = progress.value
  if (!t || !p || p.finished) return []
  const from = firstAlightIndex(p)
  return t.stops.map((stop, index) => ({ stop, index })).filter(({ stop, index }) => index >= from && !stop.cancelled)
})

function onCheckinButton() {
  if (checkedInHere.value) {
    void endCheckin('user')
    return
  }
  picking.value = !picking.value
  if (picking.value && !isDesktop.value) expanded.value = true
}

async function pickAlight(index: number) {
  const t = trip.value
  if (!t) return
  picking.value = false
  await startCheckin(t, index)
}

watch(selectedId, () => (picking.value = false))
// the stop list comes back after picking: show the current stop again
watch(picking, (v) => !v && scrollToCurrent())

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

function openChat() {
  void router.push({ name: 'chat' })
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
  <MapSheet v-model:expanded="expanded" :label="t('trip.label')" @close="close">
    <template #header>
      <header>
        <LineBadge :mode="mode" :line="line" size="lg" />
        <div class="title">
          <div class="headsign">
            <template v-if="trip?.headsign">→ {{ trip.headsign }}</template>
            <template v-else-if="tripLoading">{{ t('trip.loading') }}</template>
            <template v-else>{{ modeLabel(mode) }}</template>
          </div>
          <div class="sub">
            {{ modeLabel(mode) }}<template v-if="trainNumber"> {{ trainNumber }}</template>
            <template v-if="operator"> · {{ operator }}</template>
          </div>
        </div>
        <button v-if="expanded || isDesktop" class="icon-btn close" type="button" :aria-label="t('common.close')" @pointerdown.stop @click="close">
          <Icon name="close" />
        </button>
      </header>
    </template>

    <div class="status-row">
      <DelayChip :delay="currentDelay" :cancelled="trip?.cancelled" />
      <span
        v-if="gps"
        class="gps-chip"
        :title="t('trip.gpsTitle', gps.count)"
      >
        GPS<template v-if="gps.count > 1"> · {{ gps.count }}</template>
      </span>
      <span v-if="speed !== null && !trip?.cancelled" class="speed" :title="t('trip.speedTitle')">
        {{ speed }} km/h
      </span>
      <span v-if="nextStop" class="next">
        {{ progress?.atStop ? t('trip.stopsAt') : t('trip.nextStop') }}
        <b>{{ nextStop.name }}</b>
      </span>
      <span v-else-if="progress?.finished" class="next">{{ t('trip.finished') }}</span>
    </div>

    <div class="actions">
      <button
        class="btn checkin-btn"
        :class="checkedInHere ? 'on' : picking ? 'btn-blue' : 'btn-primary'"
        type="button"
        :disabled="!checkedInHere && (!trip || progress?.finished)"
        :aria-expanded="picking"
        @click="onCheckinButton"
      >
        <Icon name="checkin" class="btn-icon" />
        <span class="checkin-label">{{ checkedInHere ? t('trip.checkOut') : t('trip.checkIn') }}</span>
        <span class="riders" :title="ridersTitle" :aria-label="ridersTitle">
          <Icon name="person" class="riders-icon" />
          {{ riders }}
        </span>
      </button>
      <button
        class="btn follow"
        :class="{ on: following }"
        type="button"
        :aria-pressed="following"
        :title="following ? t('trip.following') : t('trip.follow')"
        @click="toggleFollow"
      >
        <Icon name="follow" class="btn-icon" />
        <span class="follow-label">{{ following ? t('trip.followingShort') : t('trip.followShort') }}</span>
      </button>
    </div>

    <div v-if="checkedInHere && checkin" class="checkin-card" :class="checkinState" role="status">
      <span class="beacon" />
      <span class="checkin-text">
        <b>{{ checkinStateText(checkinState) }}</b>
        <span>{{ t('trip.checkinInfo', { stop: checkin.alightName, time: formatTime(checkin.deadline) }) }}</span>
      </span>
      <button
        class="btn btn-blue chat-btn"
        type="button"
        :title="t('chat.openTitle')"
        :aria-label="chatUnread ? `${t('chat.openTitle')} (${t('chat.unread', chatUnread)})` : t('chat.openTitle')"
        @click="openChat"
      >
        <Icon name="chat" class="btn-icon" />
        {{ t('chat.open') }}
        <span v-if="chatUnread" class="unread">{{ chatUnread > 9 ? '9+' : chatUnread }}</span>
      </button>
    </div>

    <p v-if="tripError && !trip" class="error">{{ tripError }}</p>

    <section v-if="picking && trip" class="picker" :aria-label="t('trip.pickAlight')">
      <h3>{{ t('trip.whereAlight') }}</h3>
      <p class="hint">{{ t('trip.pickHint') }}</p>
      <p v-if="otherCheckin" class="warn">{{ t('trip.otherCheckin', { line: otherCheckin.line }) }}</p>
      <ol v-if="alightOptions.length" class="alight-list">
        <li v-for="o in alightOptions" :key="`${o.index}-${o.stop.id}`">
          <button class="alight" type="button" @click="pickAlight(o.index)">
            <span class="stop-name">{{ o.stop.name }}</span>
            <span class="alight-time">{{ formatTime(o.stop.arr ?? o.stop.scheduledArr ?? o.stop.dep) }}</span>
          </button>
        </li>
      </ol>
      <p v-else class="hint">{{ t('trip.noStopsAhead') }}</p>
      <button class="btn cancel" type="button" @click="picking = false">{{ t('common.cancel') }}</button>
    </section>

    <ol v-else-if="trip" ref="list" class="stops" :style="{ '--accent': accent.bg, '--accent-dark': accent.edge }">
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
          v-bind="s.id ? { type: 'button', title: t('trip.stopDepartures') } : {}"
          @click="openStop(s)"
        >
          <span class="stop-main">
            <span class="stop-name">{{ s.name }}</span>
            <span v-if="s.track || (checkedInHere && checkin?.alightIndex === i)" class="track">
              <span v-if="checkedInHere && checkin?.alightIndex === i" class="alight-tag">{{ t('trip.alight') }}</span>
              <template v-if="s.track">{{ t('common.track', { track: s.track }) }}</template>
            </span>
          </span>
          <span class="stop-time">
            <template v-for="st in [stopTimes(s, i, trip.stops.length - 1)]" :key="i">
              <span v-if="s.cancelled" class="rt late">{{ t('trip.stopCancelled') }}</span>
              <template v-else-if="st.delay !== null && st.delay !== 0">
                <span class="sched strike">{{ formatTime(st.scheduled) }}</span>
                <span class="rt" :class="st.delay > 0 ? 'late' : 'early'">{{ formatTime(st.actual) }}</span>
              </template>
              <span v-else class="sched" :class="{ ontime: st.delay === 0 }">{{ formatTime(st.scheduled) }}</span>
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

.actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

/* two buttons side by side on a phone: a bit tighter than the default button */
.actions .btn {
  padding: 0 10px;
  font-size: 14px;
  letter-spacing: 0.02em;
  gap: 6px;
  white-space: nowrap;
}

@media (max-width: 374px) {
  .actions .btn {
    font-size: 13px;
    letter-spacing: 0;
  }

  /* too narrow for two labels: following keeps its icon, check-in its text */
  .follow-label {
    display: none;
  }
}

/* the check-in is the main action here; following is secondary */
.checkin-btn {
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

.checkin-btn:disabled {
  opacity: 0.5;
  cursor: default;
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

.follow {
  flex: 0 1 auto;
  min-width: 0;
}

.actions .follow {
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

.gps-chip {
  flex-shrink: 0;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--green-soft);
  color: var(--green-dark);
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.04em;
  white-space: nowrap;
}

/* ---- check-in ---- */
.checkin-card {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: var(--radius);
  background: var(--green-soft);
  flex-shrink: 0;
}

.checkin-card:not(.sharing) {
  background: var(--surface-soft);
}

.beacon {
  position: relative;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--ink-mute);
}

.sharing .beacon {
  background: var(--green);
}

.sharing .beacon::after {
  content: '';
  position: absolute;
  inset: -5px;
  border-radius: 50%;
  border: 3px solid var(--green);
  animation: ripple 1.8s ease-out infinite;
}

.off-route .beacon,
.inaccurate .beacon {
  background: var(--red);
}

.checkin-text {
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

.checkin-text {
  flex: 1;
}

.chat-btn {
  position: relative;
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

.unread {
  position: absolute;
  top: -8px;
  right: -6px;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: 999px;
  border: 2px solid var(--surface);
  background: var(--red);
  color: #fff;
  font-size: 11px;
  font-weight: 900;
  line-height: 16px;
  letter-spacing: 0;
  text-align: center;
}

.picker {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  margin-top: 14px;
}

.picker h3 {
  margin: 0 0 4px;
  font-size: 17px;
  font-weight: 900;
}

.picker .hint {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
  color: var(--ink-soft);
}

.picker .warn {
  margin: 0 0 10px;
  padding: 8px 10px;
  border-radius: 12px;
  background: var(--red-soft);
  color: var(--red-dark);
  font-size: 13px;
  font-weight: 800;
}

.alight-list {
  list-style: none;
  margin: 0 -16px;
  padding: 0 16px;
  overflow-y: auto;
  overscroll-behavior: contain;
  flex: 1;
  min-height: 0;
}

.alight {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 48px;
  padding: 0 12px;
  margin: 2px 0;
  border: 2px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  color: inherit;
  text-align: left;
}

.alight:hover,
.alight:focus-visible {
  border-color: var(--blue);
  outline: none;
}

.alight .stop-name {
  flex: 1;
  min-width: 0;
}

.alight-time {
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.cancel {
  margin-top: 10px;
  flex-shrink: 0;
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
