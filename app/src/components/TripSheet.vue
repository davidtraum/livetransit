<script setup lang="ts">
import { firstAlightIndex } from '@shared/checkin'
import { delayAreas, usualDelay } from '@shared/delays'
import type { DelayProfile, TripStop } from '@shared/types'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { chatUnread } from '@/composables/useChat'
import { checkin, checkinState, checkinStateText, endCheckin, startCheckin } from '@/composables/useCheckin'
import { activeJourney, currentJourney, followNewCheckin } from '@/composables/useJourney'
import { isDesktop } from '@/composables/useLayout'
import { rememberStop } from '@/composables/useStops'
import { toast } from '@/composables/useToast'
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
import { fetchDelays } from '@/lib/api'
import { delayMinutes, formatTime, serverNow } from '@/lib/clock'
import { journeyCurrent, suggestedAlights } from '@shared/journey'
import { splitLineName } from '@shared/lineName'
import { MODE_STYLE } from '@/lib/theme'
import { usualClass, usualMinutes } from '@/lib/usualDelay'
import AlightSheet from './AlightSheet.vue'
import DelayChip from './DelayChip.vue'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'
import MapSheet from './MapSheet.vue'
import UsualDelaySheet from './UsualDelaySheet.vue'

const { t } = useI18n()
const router = useRouter()
const list = ref<HTMLElement>()
const checkinButton = ref<HTMLButtonElement>()
const expanded = ref(false)
const now = ref(serverNow())

const nowTimer = setInterval(() => (now.value = serverNow()), 5000)

/** km/h on the current hop, null while standing or when the timetable is too coarse to tell. */
const speed = ref<number | null>(null)
/** The vehicle is on the map right now (not before its data starts or after its run). */
const positioned = ref(false)
function updatePosition() {
  const p = selectedPosition()
  positioned.value = !!p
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
  updatePosition()
  updateGps()
}, 1000)
watch([selectedId, trip], () => {
  updatePosition()
  updateGps()
}, { immediate: true })

/** Basic info from the map data, shown until the full trip arrives. */
const live = computed(() => (selectedId.value ? getVehicle(selectedId.value) : undefined))
const mode = computed(() => trip.value?.mode ?? live.value?.mode ?? 'regional')
const line = computed(() => trip.value?.line ?? live.value?.line ?? '…')
const accent = computed(() => MODE_STYLE[mode.value].color)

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

// ---- where the position on the map comes from ----
/**
 * gps: people checked in on board share theirs, the only measured position.
 * Everything from the API is an estimate: the vehicle is moved along its route
 * between the times at the stops, with delays (realtime) or without (timetable).
 */
type PositionSource = 'gps' | 'realtime' | 'timetable'

const positionSource = computed<PositionSource | null>(() => {
  if (!positioned.value || trip.value?.cancelled) return null
  if (gps.value) return 'gps'
  // until the trip is loaded, the map data tells: it only has a delay with realtime data
  const realtime = trip.value ? trip.value.realtime : live.value ? live.value.delay !== null : null
  if (realtime === null) return null
  return realtime ? 'realtime' : 'timetable'
})

/** Live: the position comes from GPS on board or realtime data, not just the timetable. */
const isLive = computed(() => positionSource.value === 'gps' || positionSource.value === 'realtime')

const positionLabel = computed(() => {
  switch (positionSource.value) {
    case 'gps':
      return gps.value && gps.value.count > 1 ? `${t('trip.position.gps')} · ${gps.value.count}` : t('trip.position.gps')
    case 'realtime':
    case 'timetable':
      return t('trip.position.estimated')
    default:
      return ''
  }
})

const positionHint = computed(() => {
  switch (positionSource.value) {
    case 'gps':
      return t('trip.position.gpsHint', gps.value?.count ?? 1)
    case 'realtime':
      return t('trip.position.realtimeHint')
    case 'timetable':
      return t('trip.position.timetableHint')
    default:
      return ''
  }
})

/** Tooltips do not work on touch screens: a tap explains the chip. */
function explainPosition() {
  if (positionHint.value) toast(positionHint.value, 4500)
}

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

/** During a journey ("Fahrt" tab): the stops where getting off fits it. */
const suggestedStops = computed(() => {
  const a = activeJourney.value
  const j = currentJourney.value
  if (!a || !j || !trip.value || !journeyCurrent(a, now.value)) return []
  return suggestedAlights(j, a.goal, trip.value.id, alightOptions.value, now.value)
})

function onCheckinButton() {
  if (checkedInHere.value) {
    void endCheckin('user')
    return
  }
  picking.value = true
}

function closePicker() {
  picking.value = false
  checkinButton.value?.focus()
}

async function pickAlight(index: number) {
  const t = trip.value
  if (!t) return
  // the stop the vehicle is at or has last left: where the ride starts in the history
  const board = progress.value ? firstAlightIndex(progress.value) - 1 : null
  closePicker()
  await startCheckin(t, index, board)
  // no journey on: this ride becomes the one on the "Fahrt" tab
  followNewCheckin(t)
}

watch(selectedId, () => (picking.value = false))

const nextStop = computed<TripStop | null>(() => {
  const t = trip.value
  const p = progress.value
  if (!t || !p || p.finished) return null
  return t.stops[p.index] ?? null
})

// ---- how late the line usually is ----
const delays = ref<DelayProfile | null>(null)
const usualOpen = ref(false)
const areas = computed(() => (trip.value ? delayAreas(trip.value.stops) : []))
/** When the vehicle is due at its next stop (before and after the run: at the first or last one). */
const dueAt = computed(() => {
  const s = trip.value?.stops
  const next = nextStop.value ?? s?.[progress.value?.finished ? s.length - 1 : 0]
  return next?.scheduledArr ?? next?.scheduledDep ?? now.value
})
const usual = computed(() => (delays.value ? usualDelay(delays.value, dueAt.value) : null))
const usualLabel = computed(() => (usual.value ? t('usual.line', { delay: usualMinutes(usual.value.avg) }) : ''))

watch(
  () => trip.value?.id,
  async (id) => {
    delays.value = null
    usualOpen.value = false
    if (!id || !trip.value) return
    try {
      const found = await fetchDelays(trip.value.mode, trip.value.line, areas.value)
      if (trip.value?.id === id) delays.value = found
    } catch {
      /* an extra: the sheet does without */
    }
  },
  { immediate: true },
)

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
  <!-- peek: header, chips, next stop, buttons and the current stop -->
  <MapSheet v-model:expanded="expanded" :label="t('trip.label')" peek="38%" minimizable @close="close">
    <template #header>
      <header>
        <LineBadge :mode="mode" :line="line" size="lg" />
        <div class="title">
          <div class="headsign">
            <template v-if="trip?.headsign">→ {{ trip.headsign }}</template>
            <template v-else-if="tripLoading">{{ t('trip.loading') }}</template>
            <template v-else>{{ modeLabel(mode) }}</template>
            <span v-if="isLive" class="live-dot" role="img" :title="t('common.live')" :aria-label="t('common.live')" />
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
      <button
        v-if="positionSource"
        class="position-chip"
        :class="{ gps: positionSource === 'gps' }"
        type="button"
        :title="positionHint"
        :aria-label="positionHint"
        @click="explainPosition"
      >
        <Icon name="pin" class="position-icon" />
        {{ positionLabel }}
      </button>
      <span v-if="speed !== null && !trip?.cancelled" class="position-chip speed" :title="t('trip.speedTitle')">
        <Icon name="speed" class="position-icon" />
        {{ speed }} km/h
      </span>
      <div v-if="nextStop || progress?.finished || usual" class="next-row">
        <span v-if="nextStop" class="next">
          {{ progress?.atStop ? t('trip.stopsAt') : t('trip.nextStop') }}
          <b>{{ nextStop.name }}</b>
        </span>
        <span v-else class="next">{{ progress?.finished ? t('trip.finished') : '' }}</span>
        <button
          v-if="usual"
          class="usual"
          :class="usualClass(usual.avg)"
          type="button"
          aria-haspopup="dialog"
          :title="usualLabel"
          :aria-label="usualLabel"
          @click="usualOpen = true"
        >
          <Icon name="chart" />
          {{ t('stats.average', { value: usualMinutes(usual.avg) }) }}
        </button>
      </div>
    </div>

    <div class="actions">
      <button
        ref="checkinButton"
        class="btn checkin-btn"
        :class="checkedInHere ? 'on' : 'btn-primary'"
        type="button"
        :disabled="!checkedInHere && (!trip || progress?.finished)"
        :aria-haspopup="checkedInHere ? undefined : 'dialog'"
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

    <ol v-if="trip" ref="list" class="stops" :style="{ '--accent': accent }">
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

    <AlightSheet
      :open="picking && !!trip"
      :mode="mode"
      :line="line"
      :options="alightOptions"
      :other-line="otherCheckin?.line"
      :suggested="suggestedStops"
      @pick="pickAlight"
      @close="closePicker"
    />
    <UsualDelaySheet v-if="trip && delays" :open="usualOpen" :mode="mode" :line="line" :areas="areas" :at="dueAt" @close="usualOpen = false" />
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
  font-weight: 700;
  line-height: 1.2;
}

.live-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-left: 6px;
  border-radius: 50%;
  background: var(--green);
  vertical-align: 0.15em;
}

.sub {
  margin-top: 2px;
  font-size: 14px;
  font-weight: 500;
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
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin-bottom: 12px;
  min-width: 0;
}

.speed {
  font-variant-numeric: tabular-nums;
}

/* a line of its own below the chips, so it does not jump when a chip comes or goes */
.next-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-basis: 100%;
  min-width: 0;
}

.next {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-soft);
}

.next b {
  color: var(--ink);
  font-weight: 600;
}

/* how late the line usually is: opens the chart */
.usual {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  padding: 3px 10px 3px 8px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.usual svg {
  width: 15px;
  height: 15px;
}

.usual.ontime {
  color: var(--green-dark);
}

.usual.some {
  color: var(--orange-dark);
}

.usual.late {
  color: var(--red-dark);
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
  gap: 6px;
  white-space: nowrap;
}

@media (max-width: 374px) {
  .actions .btn {
    font-size: 13px;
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
  font-weight: 700;
  letter-spacing: 0;
  font-variant-numeric: tabular-nums;
}

.checkin-btn.on .riders {
  background: color-mix(in srgb, var(--surface) 70%, transparent);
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

.position-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  /* the border replaces 1px of padding: as tall as the delay chip next to it */
  padding: 3px 9px 3px 6px;
  /* an estimate: only an outline */
  border: 1px dashed var(--line-dark);
  border-radius: 999px;
  background: none;
  color: var(--ink-soft);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  cursor: help;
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
  font-weight: 700;
  letter-spacing: 0.04em;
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
  border: 2px solid var(--green);
  animation: ripple 1.8s ease-out infinite;
}

.off-route .beacon,
.inaccurate .beacon,
.no-gps .beacon {
  background: var(--red);
}

.checkin-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
}

.checkin-text b {
  font-size: 15px;
  font-weight: 700;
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
  font-weight: 700;
  line-height: 16px;
  letter-spacing: 0;
  text-align: center;
}

.alight-tag {
  display: inline-block;
  margin-right: 6px;
  padding: 0 6px;
  border-radius: 6px;
  background: var(--green);
  color: #fff;
  font-weight: 700;
}

.error {
  font-weight: 500;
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
  box-shadow: 0 0 0 4px var(--surface);
}

.stop.current .node::after {
  content: '';
  position: absolute;
  inset: -8px;
  border-radius: 50%;
  border: 2px solid var(--accent);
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
  font-weight: 600;
  font-size: 15px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.stop.past .stop-name {
  color: var(--ink-mute);
  font-weight: 500;
}

.stop.current .stop-name {
  font-size: 16px;
  font-weight: 700;
}

.stop.cancelled .stop-name {
  text-decoration: line-through;
  color: var(--ink-mute);
}

.track {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-soft);
}

.stop-time {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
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
