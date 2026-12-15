<script setup lang="ts">
import { distance } from '@shared/geo'
import { isRailStop, RAIL_MODE_GROUPS } from '@shared/modes'
import type { ModeGroup, StopEvent } from '@shared/types'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { userPosition } from '@/composables/useGeolocation'
import { isDesktop } from '@/composables/useLayout'
import {
  boardCursor,
  boardError,
  boardEvents,
  boardEventsKind,
  boardKind,
  boardLoading,
  boardLoadingMore,
  loadMoreEvents,
  selectedStopId,
  stopInfo,
  stopTab,
} from '@/composables/useStation'
import { getStop } from '@/composables/useStops'
import { following } from '@/composables/useTrip'
import { formatDistance, modeLabel } from '@/i18n'
import { delayMinutes, formatTime, serverNow } from '@/lib/clock'
import { MODE_STYLE } from '@/lib/theme'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'
import MapSheet from './MapSheet.vue'
import StationInfo from './StationInfo.vue'

const { t } = useI18n()
const router = useRouter()
const board = ref<HTMLElement>()
const expanded = ref(false)
const showAllLines = ref(false)
const now = ref(serverNow())
const nowTimer = setInterval(() => (now.value = serverNow()), 10_000)

/** Lines per vehicle class before the rest hides behind "+N" (one row in the panel). */
const LINES_PER_MODE = 5

/** What the map already knows, shown until the details arrive. */
const marker = computed(() => (selectedStopId.value ? getStop(selectedStopId.value) : undefined))
const name = computed(() => marker.value?.name ?? stopInfo.value?.name ?? t('stop.label'))
const modes = computed<ModeGroup[]>(() => (stopInfo.value?.modes.length ? stopInfo.value.modes : (marker.value?.modes ?? [])))
const topMode = computed<ModeGroup>(() => modes.value[0] ?? 'bus')
const kindLabel = computed(() => {
  if (!modes.value.length) return t('stop.label')
  return isRailStop(modes.value) ? t('stop.station') : t('stop.label')
})

/** Facilities, elevators etc. come from DB: only stations have them. */
const hasInfoTab = computed(() => isRailStop(modes.value))

const distanceLabel = computed(() => {
  const p = userPosition.value
  const s = marker.value ?? stopInfo.value
  if (!p || !s) return null
  const m = distance([p.lon, p.lat], [s.lon, s.lat])
  return t('common.away', { distance: formatDistance(m) })
})

/** One row per vehicle class, so 37 regional trains at a hub do not hide its S- and U-Bahn. */
const lineGroups = computed(() => {
  const groups: { mode: ModeGroup; names: string[] }[] = []
  for (const l of stopInfo.value?.lines ?? []) {
    const last = groups.at(-1)
    if (last?.mode === l.mode) last.names.push(l.name)
    else groups.push({ mode: l.mode, names: [l.name] })
  }
  return groups
})

/** "Frankfurt (Main) " or "Mannheim, ": destinations in the same town are shown without it, like on real boards. */
const townPrefix = computed(() => name.value.match(/^[^,()]+\([^)]*\)\s+|^[^,]+,\s*/)?.[0] ?? null)

function shortDirection(direction: string): string {
  const p = townPrefix.value
  return p && direction.startsWith(p) && direction.length > p.length ? direction.slice(p.length) : direction
}

// gone is gone: a departed train leaves the board right away, not at the next refresh
const events = computed(() => boardEvents.value.filter((e) => e.time >= now.value - 30))

function delay(e: StopEvent): number | null {
  return e.realtime ? delayMinutes(e.time, e.scheduled) : null
}

function countdown(e: StopEvent): string {
  const min = Math.round((e.time - now.value) / 60)
  if (min <= 0) return t('stop.now')
  return min < 60 ? t('time.minutes', { m: min }) : ''
}

function trackLabel(e: StopEvent): string | null {
  if (!e.track) return null
  return t(RAIL_MODE_GROUPS.has(e.mode) ? 'common.track' : 'common.bay', { track: e.track })
}

function openTrip(e: StopEvent) {
  void router.push({ name: 'trip', params: { id: e.tripId } })
  // a vehicle picked from the board is followed right away, like one picked in the search
  following.value = true
}

function close() {
  void router.push({ name: 'home' })
}

watch(selectedStopId, () => {
  showAllLines.value = false
  board.value?.scrollTo({ top: 0 })
})
watch(stopTab, () => board.value?.scrollTo({ top: 0 }))
// the details may show it is no station after all
watch([hasInfoTab, stopInfo], ([has, info]) => {
  if (!has && info && stopTab.value === 'info') stopTab.value = 'departures'
})

onBeforeUnmount(() => clearInterval(nowTimer))
</script>

<template>
  <MapSheet v-model:expanded="expanded" :label="t('stop.label')" peek="44%" @close="close">
    <template #header>
      <header>
        <span
          class="stop-icon"
          :style="{ background: MODE_STYLE[topMode].color }"
          aria-hidden="true"
        >
          <Icon name="stop" />
        </span>
        <div class="title">
          <h2 class="name">{{ name }}</h2>
          <div class="sub">
            <span
              v-for="m in modes"
              :key="m"
              class="mode-dot"
              :style="{ background: MODE_STYLE[m].color }"
              :title="modeLabel(m)"
            />
            <span class="sub-text">
              {{ kindLabel }}<template v-if="distanceLabel"> · {{ distanceLabel }}</template>
            </span>
          </div>
        </div>
        <button v-if="expanded || isDesktop" class="icon-btn close" type="button" :aria-label="t('common.close')" @pointerdown.stop @click="close">
          <Icon name="close" />
        </button>
      </header>
    </template>

    <div v-if="lineGroups.length && (expanded || isDesktop)" class="lines" :aria-label="t('stop.lines')">
      <div v-for="g in lineGroups" :key="g.mode" class="line-row" :aria-label="modeLabel(g.mode)">
        <LineBadge
          v-for="n in showAllLines ? g.names : g.names.slice(0, LINES_PER_MODE)"
          :key="n"
          :mode="g.mode"
          :line="n"
          size="sm"
        />
        <button
          v-if="!showAllLines && g.names.length > LINES_PER_MODE"
          class="more-lines"
          type="button"
          :aria-label="t('stop.moreLines', { n: g.names.length - LINES_PER_MODE })"
          @click="showAllLines = true"
        >
          +{{ g.names.length - LINES_PER_MODE }}
        </button>
      </div>
    </div>

    <div class="tabs" role="tablist" :aria-label="t('stop.board')">
      <button
        class="tab"
        :class="{ active: stopTab === 'departures' }"
        type="button"
        role="tab"
        :aria-selected="stopTab === 'departures'"
        @click="stopTab = 'departures'"
      >
        {{ t('stop.departures') }}
      </button>
      <button
        class="tab"
        :class="{ active: stopTab === 'arrivals' }"
        type="button"
        role="tab"
        :aria-selected="stopTab === 'arrivals'"
        @click="stopTab = 'arrivals'"
      >
        {{ t('stop.arrivals') }}
      </button>
      <button
        v-if="hasInfoTab"
        class="tab"
        :class="{ active: stopTab === 'info' }"
        type="button"
        role="tab"
        :aria-selected="stopTab === 'info'"
        @click="stopTab = 'info'"
      >
        {{ t('stop.info') }}
      </button>
    </div>

    <div ref="board" class="board">
      <StationInfo v-if="stopTab === 'info'" />
      <template v-else>
        <div v-if="boardLoading && !events.length" class="skeleton">
          <span v-for="n in 5" :key="n" />
        </div>
        <p v-else-if="boardError && !events.length" class="note error">{{ boardError }}</p>
        <p v-else-if="!events.length" class="note">
          {{ boardKind === 'departures' ? t('stop.noDepartures') : t('stop.noArrivals') }}
        </p>

        <!-- after a tab switch the old events stay, dimmed, until the new ones are there: the sheet keeps its height -->
        <ol v-if="events.length" class="events" :class="{ stale: boardEventsKind !== boardKind }" :aria-busy="boardEventsKind !== boardKind">
          <li v-for="e in events" :key="`${e.tripId}|${e.scheduled}`">
            <button class="event" :class="{ cancelled: e.cancelled }" type="button" @click="openTrip(e)">
              <span class="time">
                <template v-for="d in [delay(e)]" :key="String(d)">
                  <span class="sched" :class="{ strike: d !== null && d !== 0, ontime: d === 0 }">{{ formatTime(e.scheduled) }}</span>
                  <span v-if="d !== null && d !== 0" class="rt" :class="d > 0 ? 'late' : 'early'">{{ formatTime(e.time) }}</span>
                </template>
              </span>
              <span class="badge-col">
                <LineBadge class="badge" :mode="e.mode" :line="e.line" size="sm" />
              </span>
              <span class="main">
                <span class="direction-row">
                  <span class="direction">
                    <template v-if="boardEventsKind === 'arrivals'">{{ t('stop.from', { place: shortDirection(e.direction) || modeLabel(e.mode) }) }}</template>
                    <template v-else>{{ shortDirection(e.direction) || modeLabel(e.mode) }}</template>
                  </span>
                  <span v-if="e.realtime && !e.cancelled" class="live-dot" role="img" :title="t('common.live')" :aria-label="t('common.live')" />
                </span>
                <span v-if="trackLabel(e)" class="track" :class="{ changed: e.trackChanged }">{{ trackLabel(e) }}</span>
              </span>
              <span v-if="e.cancelled" class="in late">{{ t('stop.cancelled') }}</span>
              <span v-else class="in" :class="{ now: countdown(e) === t('stop.now') }">{{ countdown(e) }}</span>
            </button>
          </li>
        </ol>

        <button
          v-if="events.length && boardCursor && boardEventsKind === boardKind"
          class="btn later"
          type="button"
          :disabled="boardLoadingMore"
          @click="loadMoreEvents"
        >
          <Icon v-if="boardLoadingMore" name="spinner" class="later-icon" />
          {{ t('common.later') }}
        </button>
      </template>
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

.stop-icon {
  display: grid;
  place-items: center;
  width: 50px;
  height: 50px;
  flex-shrink: 0;
  border-radius: 12px;
  color: #fff;
}

.stop-icon svg {
  width: 26px;
  height: 26px;
}

.title {
  flex: 1;
  min-width: 0;
}

.name {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  margin: 0;
  font-size: 19px;
  font-weight: 700;
  line-height: 1.2;
}

.sub {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 3px;
  min-width: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-soft);
}

.sub-text {
  margin-left: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mode-dot {
  width: 10px;
  height: 10px;
  flex-shrink: 0;
  border-radius: 50%;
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

/* ---- lines serving the station ---- */
.lines {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 168px;
  margin-bottom: 12px;
  overflow-y: auto;
  flex-shrink: 0;
}

.line-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.more-lines {
  padding: 2px 9px;
  border: 0;
  border-radius: 8px;
  background: var(--surface-soft);
  color: var(--ink-soft);
  font-size: 13px;
  font-weight: 700;
}

/* ---- departures / arrivals switch ---- */
.tabs {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
  padding: 4px;
  border-radius: var(--radius);
  background: var(--surface-soft);
  border: 1px solid var(--line);
}

.tab {
  flex: 1;
  min-height: 36px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--ink-soft);
  font-size: 14px;
  font-weight: 500;
}

.tab.active {
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 1px 3px rgba(16, 24, 32, 0.12);
}

.tab:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
}

/* ---- the board ---- */
.board {
  flex: 1;
  min-height: 0;
  margin: 8px -16px 0;
  padding: 0 16px 8px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.events {
  list-style: none;
  margin: 0;
  padding: 0;
}

.events.stale {
  opacity: 0.45;
  pointer-events: none;
  transition: opacity 150ms;
}

.events li + li {
  border-top: 2px solid var(--surface-soft);
}

.event {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 56px;
  padding: 8px 4px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  text-align: left;
}

.event:hover,
.event:focus-visible {
  background: var(--surface-soft);
  outline: none;
}

.time {
  display: flex;
  flex-direction: column;
  width: 44px;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  font-size: 15px;
  line-height: 1.2;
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

.rt.early {
  color: var(--blue-dark);
}

.badge-col {
  display: flex;
  width: 64px;
  flex-shrink: 0;
}

/* long names ("FlixBus N952") must not push the destination out */
.badge {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: center;
}

.main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.direction-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.live-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--green);
}

.direction {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 600;
}

.track {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-soft);
}

.track.changed {
  color: var(--red-dark);
}

.in {
  flex-shrink: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.in.now {
  color: var(--green-dark);
}

.in.late {
  color: var(--red);
}

.event.cancelled .direction,
.event.cancelled .time {
  color: var(--ink-mute);
  text-decoration: line-through;
}

.note {
  margin: 18px 4px;
  font-weight: 500;
  color: var(--ink-soft);
}

.note.error {
  color: var(--red-dark);
}

.later {
  width: 100%;
  margin-top: 8px;
}

.later-icon {
  width: 18px;
  height: 18px;
}

.skeleton {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 16px;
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
