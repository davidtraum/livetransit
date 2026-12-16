<script setup lang="ts">
import type { JourneyStop, JourneyTransitLeg, JourneyWalkLeg } from '@shared/types'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import {
  activeJourney,
  currentJourney,
  journeyArrival,
  journeyNow,
  journeyPos,
  journeyProblems,
  journeyRealtime,
  journeyRestored,
  journeyViewOpen,
} from '@/composables/useJourney'
import { focusOnMap, journeyMapLoading, journeyMapOpen, journeyMapShape } from '@/composables/useJourneyMap'
import { isDesktop } from '@/composables/useLayout'
import { formatDistance, modeLabel } from '@/i18n'
import { formatDuration, formatTime } from '@/lib/clock'
import { isRide, shiftedTail } from '@shared/journey'
import { journeyStations, stationStay, type JourneyStation } from '@/lib/journeyMap'
import { MODE_STYLE } from '@/lib/theme'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'
import MapSheet from './MapSheet.vue'

/** The journey › "Karte": the journey on the map, with its stations and changes listed below it. */
const { t } = useI18n()
const router = useRouter()
const expanded = ref(false)
const list = ref<HTMLElement>()

// part of the journey: its live data is loaded as often as on its page
onMounted(() => {
  journeyMapOpen.value = true
  journeyViewOpen.value = true
})
onBeforeUnmount(() => {
  journeyMapOpen.value = false
  journeyViewOpen.value = false
})

const a = activeJourney
const j = currentJourney
const now = journeyNow
const shape = journeyMapShape

// no journey (any more): the planner, to pick one; right after the start it may still be loading
watch(
  [a, journeyRestored],
  ([v, restored]) => restored && !v && void router.replace({ name: 'planner' }),
  { immediate: true },
)

const realtime = journeyRealtime
const tail = computed(() => (j.value && a.value ? shiftedTail(j.value, a.value.tail) : null))

/* ---- header ---- */

const arrival = journeyArrival

const remaining = computed(() => {
  const arr = arrival.value?.time
  return arr != null && arr > now.value ? formatDuration(arr - now.value) : null
})

function delayClass(time: number | null, scheduled: number | null): string {
  if (time == null || scheduled == null || !realtime.value) return ''
  const min = Math.round((time - scheduled) / 60)
  return min <= -1 ? 'early' : min >= 1 ? 'late' : 'ontime'
}

const timeOf = (s: JourneyStop) => s.time ?? s.scheduled
const stopClass = (s: JourneyStop) => delayClass(s.time, s.scheduled)

/* ---- stations, rides, changes and walks, in order ---- */

type Row =
  | { kind: 'walk'; key: string; leg: JourneyWalkLeg; place: string | null; to: boolean; past: boolean }
  | { kind: 'station'; key: string; station: JourneyStation; past: boolean; stay: number | null; walk: number; distance: number | null }
  | { kind: 'ride'; key: string; index: number; leg: JourneyTransitLeg; past: boolean; current: boolean }

const departed = (s: JourneyStop) => (timeOf(s) ?? 0) <= now.value

const rows = computed<Row[]>(() => {
  const jj = j.value
  const pos = journeyPos.value
  if (!jj || !pos) return []
  // before where you are (checked in to a later ride, say): done, whatever the clock says
  const behind = (i: number) => pos.kind === 'end' || ((pos.kind === 'ride' || pos.kind === 'change') && i < pos.leg)
  const onIt = (i: number) => pos.kind === 'ride' && pos.leg === i
  // still at the station while waiting for a ride that does not come
  const waitingFor = (i: number) => (pos.kind === 'change' || pos.kind === 'before') && pos.leg === i
  const ridePast = (i: number) => behind(i) || (departed((jj.legs[i] as JourneyTransitLeg).to) && !onIt(i))
  const walks = (from: number, to: number) =>
    jj.legs.slice(from, to).flatMap((l, k) => (l.kind === 'walk' ? [{ leg: l, i: from + k }] : []))
  const walkTime = (from: number, to: number) => walks(from, to).reduce((s, w) => s + w.leg.arr - w.leg.dep, 0)
  /** meters of those walks; null when one of them does not say */
  const walkMeters = (from: number, to: number) => {
    const list = walks(from, to)
    return list.length && list.every((w) => w.leg.distance != null) ? list.reduce((m, w) => m + w.leg.distance!, 0) : null
  }

  const out: Row[] = []
  const rides = jj.legs.flatMap((l, i) => (isRide(l) ? [i] : []))
  if (!rides.length) return out
  // to the first station: from the address searched from
  for (const w of walks(0, rides[0])) {
    out.push({ kind: 'walk', key: `w${w.i}`, leg: w.leg, place: w.leg.from ?? a.value?.fromLabel ?? null, to: false, past: w.leg.arr <= now.value })
  }
  const stations = journeyStations(jj)
  stations.forEach((s, n) => {
    const next = stations[n + 1]
    out.push({
      kind: 'station',
      key: `s${s.key}`,
      station: s,
      past: s.dep ? behind(s.dep.leg) || (departed(s.dep.stop) && !waitingFor(s.dep.leg)) : ridePast(s.arr!.leg),
      stay: s.role === 'change' ? stationStay(s, next) : null,
      // changing at one station: the walk from one platform to the other
      walk: s.arr && s.dep ? walkTime(s.arr.leg + 1, s.dep.leg) : 0,
      distance: s.arr && s.dep ? walkMeters(s.arr.leg + 1, s.dep.leg) : null,
    })
    if (s.dep) {
      const i = s.dep.leg
      out.push({ kind: 'ride', key: `r${i}`, index: i, leg: jj.legs[i] as JourneyTransitLeg, past: ridePast(i), current: onIt(i) })
    } else if (s.arr && next?.dep) {
      // on foot to another station
      for (const w of walks(s.arr.leg + 1, next.dep.leg)) {
        out.push({ kind: 'walk', key: `w${w.i}`, leg: w.leg, place: w.leg.to ?? next.name, to: true, past: behind(next.dep.leg) || departed(next.dep.stop) })
      }
    }
  })
  // after the last ride: walks still inside the journey, then the one to the address searched for
  for (const w of walks(rides[rides.length - 1] + 1, jj.legs.length)) {
    out.push({ kind: 'walk', key: `w${w.i}`, leg: w.leg, place: w.leg.to, to: true, past: w.leg.arr <= now.value })
  }
  if (tail.value && !a.value?.incomplete) {
    out.push({ kind: 'walk', key: 'tail', leg: tail.value, place: a.value?.toLabel ?? null, to: true, past: tail.value.arr <= now.value })
  }
  return out
})

/** the way on from the last ride to the goal is missing (no connection found after a change) */
const gap = computed(() => journeyProblems.value.find((i) => i.kind === 'gap') ?? null)

const walkText = (w: JourneyWalkLeg) => walkFor(w.arr - w.dep, w.distance)

/** "5 min Fußweg (350 m)", the distance when it is known. */
function walkFor(seconds: number, distance: number | null): string {
  const duration = formatDuration(seconds)
  return distance ? t('journey.walkDistance', { duration, distance: formatDistance(distance) }) : t('journey.walk', { duration })
}

const rideTime = (leg: JourneyTransitLeg) => {
  const dep = timeOf(leg.from)
  const arr = timeOf(leg.to)
  return dep != null && arr != null && arr > dep ? formatDuration(arr - dep) : null
}

/** The rail through a station: in the color of the ride that arrives there and of the one that leaves. */
function railColors(s: JourneyStation) {
  const color = (leg: number | undefined) => {
    const l = leg == null ? undefined : j.value?.legs[leg]
    return l && isRide(l) ? MODE_STYLE[l.mode].color : 'transparent'
  }
  return { '--above': color(s.arr?.leg), '--below': color(s.dep?.leg) }
}

/** routes of some rides could not be loaded: they are missing on the map */
const missing = computed(() => !journeyMapLoading.value && !!shape.value?.missing.length)

/* ---- looking at a part of it ---- */

/** On phones the list moves out of the way, so the map shows what was picked. */
function collapse() {
  if (!isDesktop.value) expanded.value = false
}

function showAll() {
  const b = shape.value?.bounds
  if (!b) return
  focusOnMap({ bounds: b })
  collapse()
}

function showStation(s: JourneyStation) {
  const at = shape.value?.at[s.key]
  if (!at) return
  focusOnMap({ center: at })
  collapse()
}

function showRide(i: number) {
  const b = shape.value?.rides[i]
  if (!b) return
  focusOnMap({ bounds: b })
  collapse()
}

function close() {
  void router.push({ name: 'journey' })
}

/** The list starts where you are: the ride you are on, else the first thing still ahead. */
function scrollToNow() {
  const go = () => {
    const el = list.value?.querySelector<HTMLElement>('.ride.current, .station:not(.past), .ride:not(.past)')
    if (el && list.value) list.value.scrollTop = el.offsetTop - 4
  }
  void nextTick(go)
  // once the sheet has settled at its new height (it eases there)
  setTimeout(go, 320)
}

onMounted(scrollToNow)
watch(() => !!j.value, (has) => has && scrollToNow())
// pulled up or put down again (also after picking a part of the journey): back to where you are
watch(expanded, scrollToNow)
</script>

<template>
  <MapSheet v-if="a && j" v-model:expanded="expanded" :label="t('journeyMap.label')" peek="36%" :search-bar="false" @close="close">
    <template #header>
      <header>
        <button class="icon-btn back" type="button" :aria-label="t('journeyMap.back')" :title="t('journeyMap.back')" @pointerdown.stop @click="close">
          <Icon name="chevron" />
        </button>
        <div class="title">
          <h2>{{ t('current.heading', { place: a.toLabel }) }}</h2>
          <p v-if="arrival" class="sub">
            <i18n-t keypath="current.arrival" tag="span" scope="global" class="nowrap">
              <template #time>
                <b :class="delayClass(arrival.time, arrival.scheduled)">{{ formatTime(arrival.time) }}</b>
              </template>
            </i18n-t>
            <span v-if="remaining" class="nowrap"> · {{ t('current.remaining', { duration: remaining }) }}</span>
          </p>
        </div>
      </header>
    </template>

    <div class="tools">
      <button class="whole" type="button" :disabled="!shape?.bounds" @click="showAll">
        <Icon name="route" />
        {{ t('journeyMap.whole') }}
      </button>
      <span v-if="journeyMapLoading" class="note" role="status">
        <Icon name="spinner" />
        {{ t('journeyMap.loading') }}
      </span>
      <span v-else-if="missing" class="note" role="status">{{ t('journeyMap.missing') }}</span>
    </div>

    <ol ref="list" class="course">
      <template v-for="r in rows" :key="r.key">
        <li v-if="r.kind === 'walk'" class="walk" :class="{ past: r.past }">
          <span class="t" />
          <span class="rail"><Icon name="walk" /></span>
          <span class="walk-text">
            {{ walkText(r.leg) }}<template v-if="r.place"> · {{ r.to ? t('journey.walkTo', { place: r.place }) : t('journey.walkFrom', { place: r.place }) }}</template>
          </span>
        </li>

        <li v-else-if="r.kind === 'station'" class="station" :class="[r.station.role, { past: r.past }]" :style="railColors(r.station)">
          <button class="row" type="button" :disabled="!shape?.at[r.station.key]" :title="t('journeyMap.showStation')" @click="showStation(r.station)">
            <span class="t">
              <span v-if="r.station.arr" :class="stopClass(r.station.arr.stop)">{{ formatTime(timeOf(r.station.arr.stop)) }}</span>
              <span v-if="r.station.dep" :class="stopClass(r.station.dep.stop)">{{ formatTime(timeOf(r.station.dep.stop)) }}</span>
            </span>
            <span class="rail"><span class="marker" /></span>
            <span class="station-text">
              <span class="station-name" :class="{ strike: (r.station.dep ?? r.station.arr)?.stop.cancelled }">{{ r.station.name }}</span>
              <span v-if="r.station.role === 'change'" class="change">
                <Icon name="swap" />
                <span>
                  {{ r.stay != null && r.stay >= 60 ? t('journeyMap.change', { duration: formatDuration(r.stay) }) : t('journey.transfer') }}
                  <template v-if="r.walk"> · {{ walkFor(r.walk, r.distance) }}</template>
                </span>
              </span>
              <span v-if="r.station.arr?.stop.track || r.station.dep?.stop.track" class="tracks">
                <span v-if="r.station.arr?.stop.track" class="track" :class="{ changed: r.station.arr.stop.trackChanged }">
                  {{ t('common.track', { track: r.station.arr.stop.track }) }}
                </span>
                <span v-if="r.station.arr?.stop.track && r.station.dep?.stop.track" class="arrow" aria-hidden="true">→</span>
                <span v-if="r.station.dep?.stop.track" class="track" :class="{ changed: r.station.dep.stop.trackChanged }">
                  {{ t('common.track', { track: r.station.dep.stop.track }) }}
                </span>
              </span>
            </span>
          </button>
        </li>

        <li
          v-else
          class="ride"
          :class="{ past: r.past, current: r.current, cancelled: r.leg.cancelled }"
          :style="{ '--accent': MODE_STYLE[r.leg.mode].color }"
        >
          <button class="row" type="button" :disabled="!shape?.rides[r.index]" :title="t('journeyMap.showRide')" @click="showRide(r.index)">
            <span class="t" />
            <span class="rail"><span class="bar" /></span>
            <span class="ride-text">
              <span class="ride-head">
                <LineBadge :mode="r.leg.mode" :line="r.leg.line" size="sm" />
                <span class="headsign">{{ r.leg.headsign ? `→ ${r.leg.headsign}` : modeLabel(r.leg.mode) }}</span>
              </span>
              <span class="ride-meta">
                <span v-if="r.current" class="now"><span class="pulse" />{{ t('current.now.label') }}</span>
                <span v-if="r.leg.cancelled" class="warn">{{ t('journey.cancelled') }}</span>
                <template v-else>
                  {{ t('journey.stops', r.leg.intermediate.length) }}<template v-if="rideTime(r.leg)"> · {{ rideTime(r.leg) }}</template>
                </template>
              </span>
            </span>
          </button>
        </li>
      </template>

      <li v-if="gap" class="walk gap">
        <span class="t" />
        <span class="rail"><Icon name="alert" /></span>
        <span class="walk-text">{{ t('current.issue.gap', { place: gap.place ?? '' }) }}</span>
      </li>
    </ol>
  </MapSheet>
</template>

<style scoped>
header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 4px 0 10px;
}

.title {
  flex: 1;
  min-width: 0;
}

h2 {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 19px;
  font-weight: 700;
  line-height: 1.2;
}

.sub {
  margin: 2px 0 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-soft);
}

.sub b {
  font-weight: 700;
  color: var(--ink);
}

.nowrap {
  white-space: nowrap;
}

.back {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  margin-left: -8px;
}

.back svg {
  width: 22px;
  height: 22px;
  transform: rotate(180deg);
}

.late {
  color: var(--red) !important;
}

.early {
  color: var(--blue-dark) !important;
}

.ontime {
  color: var(--green-dark) !important;
}

/* ---- the whole journey, loading ---- */
.tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  flex-shrink: 0;
  margin-bottom: 6px;
}

.whole {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 0 12px 0 10px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface);
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
}

.whole:hover:not(:disabled) {
  background: var(--surface-soft);
}

.whole:disabled {
  opacity: 0.5;
}

.whole svg {
  width: 16px;
  height: 16px;
}

.note {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
}

.note svg {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

/* ---- the course: time, rail, text ---- */
.course {
  /* offsetParent for scrolling to where you are */
  position: relative;
  list-style: none;
  margin: 4px -16px 0;
  padding: 2px 16px 8px;
  overflow-y: auto;
  overscroll-behavior: contain;
  flex: 1;
  min-height: 0;
}

.row,
.walk {
  display: grid;
  grid-template-columns: 46px 22px minmax(0, 1fr);
  align-items: center;
  column-gap: 10px;
  width: 100%;
}

.row {
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: none;
  color: inherit;
  text-align: left;
}

button.row:not(:disabled):hover,
button.row:focus-visible {
  background: var(--surface-soft);
  outline: none;
}

button.row:disabled {
  cursor: default;
}

.past {
  opacity: 0.5;
}

.t {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-variant-numeric: tabular-nums;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.2;
}

.rail {
  position: relative;
  display: grid;
  place-items: center;
  align-self: stretch;
}

/* ---- stations ---- */
.station .row {
  min-height: 52px;
}

/* the rail of the ride arriving (above) and leaving (below) */
.station .rail::before,
.station .rail::after {
  content: '';
  position: absolute;
  left: 50%;
  width: 6px;
  height: 50%;
  margin-left: -3px;
}

.station .rail::before {
  top: 0;
  background: var(--above);
}

.station .rail::after {
  bottom: 0;
  background: var(--below);
}

.marker {
  position: relative;
  z-index: 1;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--ink);
  box-shadow: 0 0 0 3px var(--surface);
}

/* changes as a ring, like on the map */
.station.change .marker {
  border: 4px solid var(--ink);
  background: var(--surface);
}

.station-text {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  min-width: 0;
  padding: 6px 6px 6px 0;
}

.station-name {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 16px;
  font-weight: 700;
}

.strike {
  color: var(--ink-mute);
  text-decoration: line-through;
}

.change {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-soft);
}

.change svg {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}

.tracks {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--ink-mute);
}

.track {
  padding: 1px 7px;
  border-radius: 7px;
  background: var(--surface-soft);
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-soft);
}

.track.changed {
  background: var(--red-soft);
  color: var(--red-dark);
}

/* ---- rides: the rail in the color of the vehicle ---- */
.ride .row {
  min-height: 56px;
}

.bar {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 6px;
  margin-left: -3px;
  border-radius: 3px;
  background: var(--accent);
}

.ride.cancelled .bar {
  background: repeating-linear-gradient(var(--accent) 0 6px, transparent 6px 12px);
}

.ride.current .row {
  background: color-mix(in srgb, var(--accent) 12%, var(--surface));
}

.ride.current button.row:not(:disabled):hover,
.ride.current button.row:focus-visible {
  background: color-mix(in srgb, var(--accent) 18%, var(--surface));
}

.ride-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 6px 6px 6px 0;
}

.ride-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.headsign {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 600;
}

.ride-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
}

.now {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 700;
  color: var(--green-dark);
}

.warn {
  font-weight: 700;
  color: var(--red-dark);
}

.pulse {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--green);
  box-shadow: 0 0 0 0 color-mix(in srgb, var(--green) 60%, transparent);
  animation: ping 1.8s ease-out infinite;
}

@keyframes ping {
  to {
    box-shadow: 0 0 0 7px transparent;
  }
}

/* ---- walks (and a missing way on) ---- */
.walk {
  min-height: 40px;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
}

.walk .rail svg {
  width: 18px;
  height: 18px;
}

/* dotted, like the walks on the map */
.walk .rail::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  margin-left: -1.5px;
  border-left: 3px dotted var(--line-dark);
}

.walk .rail svg {
  position: relative;
  z-index: 1;
  padding: 2px 0;
  background: var(--surface);
}

.walk-text {
  min-width: 0;
  padding: 8px 6px 8px 0;
}

.gap {
  color: var(--red-dark);
  font-weight: 600;
}

.gap .rail::before {
  display: none;
}
</style>
