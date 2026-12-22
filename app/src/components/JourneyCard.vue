<script setup lang="ts">
import { ticketQuery, ticketTrip } from '@shared/tickets'
import type { Journey, JourneyStop, JourneyTransitLeg, JourneyWalkLeg } from '@shared/types'
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatDistance, modeLabel } from '@/i18n'
import { apiUrl } from '@/lib/api'
import { formatDuration, formatTime } from '@/lib/clock'
import { normalize } from '@shared/normalize'
import { splitLineName } from '@shared/lineName'
import { MODE_STYLE } from '@/lib/theme'
import { percent, usualClass, usualMinutes } from '@/lib/usualDelay'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'
import UsualDelaySheet from './UsualDelaySheet.vue'

const props = defineProps<{
  journey: Journey
  /** server time, ticks while the list is open */
  now: number
  /** names for walks that start/end at the searched address or position */
  fromLabel: string
  toLabel: string
  /** names of the via stops the search asked for */
  via?: string[]
  /** the user saved this connection ("Verbindung merken") */
  saved?: boolean
  /** starts open, e.g. in the list of saved connections */
  open?: boolean
  /** no "Verbindung merken" (e.g. among the alternatives of a journey) */
  hideSave?: boolean
  /** a main action above the details, e.g. "Fahrt starten" */
  pickLabel?: string
}>()

const emit = defineEmits<{ live: [tripId: string]; save: []; pick: [] }>()
const { t } = useI18n()

const expanded = ref(props.open ?? false)
const openStops = reactive(new Set<number>())

/** A vehicle counts as on its way shortly before it leaves its first stop. */
const LIVE_LEAD_SECONDS = 120

type Step =
  | { kind: 'ride'; leg: JourneyTransitLeg; key: string }
  | { kind: 'transfer'; seconds: number; walk: JourneyWalkLeg | null; tight: boolean; at: string; via: boolean; key: string }
  | { kind: 'walk'; leg: JourneyWalkLeg; from: string; to: string; key: string }

const rides = computed(() => props.journey.legs.filter((l): l is JourneyTransitLeg => l.kind === 'transit'))

/**
 * Via stops come by name: the stop ids of a connection are platforms, the
 * picked via is the station. Names that do not match just stay unmarked.
 */
const viaNames = computed(() => new Set((props.via ?? []).map(normalize)))
const isVia = (name: string) => viaNames.value.has(normalize(name))

/** Rides, with the waits and walks between them folded into "Umstieg" steps. */
const steps = computed<Step[]>(() => {
  const out: Step[] = []
  let prev: JourneyTransitLeg | null = null
  let walk: JourneyWalkLeg | null = null
  const pushWalk = (w: JourneyWalkLeg, i: number) =>
    out.push({ kind: 'walk', leg: w, from: w.from ?? props.fromLabel, to: w.to ?? props.toLabel, key: `w${i}` })

  props.journey.legs.forEach((leg, i) => {
    if (leg.kind === 'walk') {
      if (walk) pushWalk(walk, i - 1)
      walk = leg
      return
    }
    if (prev) {
      const seconds = (leg.from.time ?? 0) - (prev.to.time ?? 0)
      const needed = walk ? walk.arr - walk.dep : 0
      const at = prev.to.name
      out.push({ kind: 'transfer', seconds, walk, tight: seconds < needed, at, via: isVia(at), key: `t${i}` })
    } else if (walk) {
      pushWalk(walk, i - 1)
    }
    walk = null
    prev = leg
    out.push({ kind: 'ride', leg, key: `r${i}` })
  })
  if (walk) pushWalk(walk, props.journey.legs.length - 1)
  return out
})

/** The proportional bar: rides in their mode color, waits and walks as gaps. */
const bar = computed(() => {
  const parts: { key: string; ride?: JourneyTransitLeg; grow: number }[] = []
  let t = props.journey.dep
  props.journey.legs.forEach((leg, i) => {
    const start = leg.kind === 'walk' ? leg.dep : (leg.from.time ?? t)
    const end = leg.kind === 'walk' ? leg.arr : (leg.to.time ?? start)
    if (start > t) parts.push({ key: `g${i}`, grow: start - t })
    if (leg.kind === 'transit') parts.push({ key: `r${i}`, ride: leg, grow: Math.max(60, end - start) })
    else parts.push({ key: `w${i}`, grow: end - start })
    t = Math.max(t, end)
  })
  return parts
})

const realtime = computed(() => rides.value.some((r) => r.realtime))
const cancelled = computed(() => rides.value.some((r) => r.cancelled || r.from.cancelled || r.to.cancelled))
const broken = computed(() => steps.value.some((s) => s.kind === 'transfer' && s.tight))
const firstRide = computed(() => rides.value[0] ?? null)
/** How late the last ride usually is: what to expect at the destination. */
const usualArrival = computed(() => rides.value.at(-1)?.usual ?? null)
const usualText = (seconds: number) => t('stats.average', { value: usualMinutes(seconds) })

/** The ride whose usual delays are open. */
const usualOf = ref<JourneyTransitLeg | null>(null)
const usualOpen = ref(false)
function showUsual(leg: JourneyTransitLeg) {
  usualOf.value = leg
  usualOpen.value = true
}

/** Prices and tickets on bahn.de (by way of the worker, which knows DB's station numbers); null if there is nothing to buy there. */
const ticketHref = computed(() => {
  const trip = ticketTrip(props.journey, props.now)
  return trip ? apiUrl(`/api/tickets?${ticketQuery(trip)}`) : null
})

function isLive(leg: JourneyTransitLeg): boolean {
  if (leg.cancelled || leg.runStart == null || leg.runEnd == null) return false
  return props.now >= leg.runStart - LIVE_LEAD_SECONDS && props.now <= leg.runEnd
}


function delayClass(actual: number | null, scheduled: number | null): string {
  if (actual == null || scheduled == null) return ''
  const min = Math.round((actual - scheduled) / 60)
  if (min <= -1) return 'early'
  return min >= 1 ? 'late' : 'ontime'
}

function stopDelay(s: JourneyStop, leg: JourneyTransitLeg) {
  return leg.realtime ? delayClass(s.time, s.scheduled) : ''
}

const lineLabel = (leg: JourneyTransitLeg) => splitLineName(leg.line).line

function toggleStops(i: number) {
  if (openStops.has(i)) openStops.delete(i)
  else openStops.add(i)
}

const walkText = (w: JourneyWalkLeg) => {
  const duration = formatDuration(w.arr - w.dep)
  return w.distance ? t('journey.walkDistance', { duration, distance: formatDistance(w.distance) }) : t('journey.walk', { duration })
}
</script>

<template>
  <article class="card" :class="{ expanded, cancelled }">
    <button class="summary" type="button" :aria-expanded="expanded" @click="expanded = !expanded">
      <div class="times">
        <div class="time-col">
          <span class="time">{{ formatTime(journey.scheduledDep) }}</span>
          <span v-if="realtime" class="rt" :class="delayClass(journey.dep, journey.scheduledDep)">
            {{ formatTime(journey.dep) }}
          </span>
        </div>
        <span class="dash">–</span>
        <div class="time-col">
          <span class="time">{{ formatTime(journey.scheduledArr) }}</span>
          <span v-if="realtime" class="rt" :class="delayClass(journey.arr, journey.scheduledArr)">
            {{ formatTime(journey.arr) }}
          </span>
        </div>
        <div class="meta">
          <span class="duration">{{ formatDuration(journey.arr - journey.dep) }}</span>
          <span class="transfers">
            {{ rides.length === 0 ? t('journey.walkOnly') : t('journey.transfers', journey.transfers) }}
          </span>
        </div>
      </div>

      <div class="bar" aria-hidden="true">
        <template v-for="p in bar" :key="p.key">
          <span
            v-if="p.ride"
            class="bar-ride"
            :class="{ live: isLive(p.ride) }"
            :style="{
              flexGrow: p.grow,
              background: MODE_STYLE[p.ride.mode].color,
              color: MODE_STYLE[p.ride.mode].text,
            }"
          >
            {{ lineLabel(p.ride) }}
          </span>
          <span v-else class="bar-gap" :style="{ flexGrow: p.grow }" />
        </template>
      </div>

      <div class="info">
        <span v-if="saved" class="saved-mark" :title="t('journey.saved')"><Icon name="bookmark" /></span>
        <span v-if="cancelled" class="warn">{{ t('journey.cancelled') }}</span>
        <span v-else-if="broken" class="warn">{{ t('journey.atRisk') }}</span>
        <span v-if="firstRide" class="first">
          <template v-if="firstRide.from.track">
            {{ t('journey.departsFrom') }}
            <span :class="{ changed: firstRide.from.trackChanged }">{{ t('common.track', { track: firstRide.from.track }) }}</span> ·
          </template>
          {{ firstRide.from.name }}
        </span>
        <span
          v-if="usualArrival && !cancelled"
          class="usual"
          :class="usualClass(usualArrival.avg)"
          :title="t('usual.arrival', { delay: usualMinutes(usualArrival.avg) })"
          :aria-label="t('usual.arrival', { delay: usualMinutes(usualArrival.avg) })"
        >
          <Icon name="chart" />
          {{ usualText(usualArrival.avg) }}
        </span>
      </div>
    </button>

    <ol v-if="expanded" class="details">
      <li v-if="!hideSave || pickLabel || ticketHref" class="save-row">
        <button v-if="pickLabel" class="btn btn-primary pick-btn" type="button" @click="emit('pick')">
          <Icon name="journey" />
          {{ pickLabel }}
        </button>
        <template v-if="!hideSave">
          <button
            class="save-btn"
            :class="{ on: saved }"
            type="button"
            :aria-pressed="!!saved"
            :title="saved ? t('journey.unsave') : t('journey.save')"
            :aria-label="saved ? t('journey.unsave') : t('journey.save')"
            @click="emit('save')"
          >
            <Icon name="bookmark" />
          </button>
        </template>
        <a
          v-if="ticketHref"
          class="save-btn ticket-btn"
          :href="ticketHref"
          target="_blank"
          rel="noopener noreferrer"
          :title="t('journey.ticketsHint')"
          :aria-label="t('journey.tickets')"
        >
          <Icon name="ticket" />
        </a>
      </li>
      <template v-for="(s, si) in steps" :key="s.key">
        <li v-if="s.kind === 'ride'" class="ride" :style="{ '--accent': MODE_STYLE[s.leg.mode].color }">
          <div class="stop-row">
            <div class="t">
              <span class="sched" :class="{ strike: s.leg.from.cancelled }">{{ formatTime(s.leg.from.scheduled) }}</span>
              <span v-if="stopDelay(s.leg.from, s.leg)" class="rt" :class="stopDelay(s.leg.from, s.leg)">{{ formatTime(s.leg.from.time) }}</span>
            </div>
            <span class="node" />
            <span class="stop-name">{{ s.leg.from.name }}</span>
            <span v-if="s.leg.from.track" class="track" :class="{ changed: s.leg.from.trackChanged }">{{ t('common.track', { track: s.leg.from.track }) }}</span>
          </div>

          <div class="ride-body">
            <div class="ride-head">
              <LineBadge :mode="s.leg.mode" :line="s.leg.line" size="sm" />
              <span class="headsign">{{ s.leg.headsign ? `→ ${s.leg.headsign}` : modeLabel(s.leg.mode) }}</span>
              <button
                v-if="isLive(s.leg)"
                class="live-btn"
                type="button"
                :title="t('journey.follow')"
                :aria-label="t('journey.follow')"
                @click="emit('live', s.leg.tripId)"
              >
                <Icon name="follow" />
              </button>
            </div>
            <div class="ride-sub">
              <template v-if="splitLineName(s.leg.line).number">{{ modeLabel(s.leg.mode) }} {{ splitLineName(s.leg.line).number }} · </template>
              <template v-if="s.leg.operator">{{ s.leg.operator }} · </template>
              {{ formatDuration((s.leg.to.time ?? 0) - (s.leg.from.time ?? 0)) }}
            </div>
            <p v-if="s.leg.cancelled" class="warn-line">{{ t('journey.rideCancelled') }}</p>
            <button v-if="s.leg.usual?.area" class="stops-toggle usual-btn" type="button" aria-haspopup="dialog" :title="t('usual.title')" @click="showUsual(s.leg)">
              <Icon name="chart" />
              {{ t('usual.ride', { delay: usualText(s.leg.usual.avg), punctual: percent(s.leg.usual.punctual) }) }}
            </button>

            <button v-if="s.leg.intermediate.length" class="stops-toggle" type="button" :aria-expanded="openStops.has(si)" @click="toggleStops(si)">
              <Icon name="chevron" :class="{ open: openStops.has(si) }" />
              {{ t('journey.stops', s.leg.intermediate.length) }}
            </button>
            <ul v-if="openStops.has(si)" class="intermediate">
              <li v-for="(m, mi) in s.leg.intermediate" :key="mi" :class="{ cancelled: m.cancelled, via: isVia(m.name) }">
                <span class="t small">
                  <span :class="stopDelay(m, s.leg) && stopDelay(m, s.leg) !== 'ontime' ? `rt ${stopDelay(m, s.leg)}` : ''">{{ formatTime(m.time) }}</span>
                </span>
                <span class="mini-node" />
                <span class="mid-name">{{ m.name }}</span>
              </li>
            </ul>
          </div>

          <div class="stop-row">
            <div class="t">
              <span class="sched" :class="{ strike: s.leg.to.cancelled }">{{ formatTime(s.leg.to.scheduled) }}</span>
              <span v-if="stopDelay(s.leg.to, s.leg)" class="rt" :class="stopDelay(s.leg.to, s.leg)">{{ formatTime(s.leg.to.time) }}</span>
            </div>
            <span class="node" />
            <span class="stop-name">{{ s.leg.to.name }}</span>
            <span v-if="s.leg.to.track" class="track" :class="{ changed: s.leg.to.trackChanged }">{{ t('common.track', { track: s.leg.to.track }) }}</span>
          </div>
        </li>

        <li v-else-if="s.kind === 'transfer'" class="gap-step" :class="{ tight: s.tight }">
          <Icon :name="s.walk ? 'walk' : 'clock'" />
          <span>
            <b>{{ s.tight ? t('journey.atRisk') : s.via ? t('journey.stayAt', { place: s.at }) : t('journey.transfer') }}</b>
            · {{ formatDuration(Math.max(0, s.seconds)) }}
            <template v-if="s.walk"> · {{ walkText(s.walk) }}</template>
          </span>
        </li>

        <li v-else class="gap-step">
          <Icon name="walk" />
          <span>
            <b>{{ walkText(s.leg) }}</b>
            <span class="walk-to"> {{ si === 0 ? t('journey.walkFrom', { place: s.from }) : t('journey.walkTo', { place: s.to }) }}</span>
          </span>
        </li>
      </template>
    </ol>

    <UsualDelaySheet
      v-if="usualOf?.usual?.area"
      :open="usualOpen"
      :mode="usualOf.mode"
      :line="usualOf.line"
      :areas="[usualOf.usual.area]"
      :at="usualOf.to.scheduled ?? usualOf.to.time ?? now"
      :stop="usualOf.to.name"
      @close="usualOpen = false"
    />
  </article>
</template>

<style scoped>
.card {
  border-radius: var(--radius-lg);
  border: 1px solid var(--line);
  background: var(--surface);
  overflow: hidden;
}

.summary {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  padding: 14px 16px 12px;
  border: 0;
  background: transparent;
  text-align: left;
}

.summary:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: -3px;
}

.times {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.time-col {
  display: flex;
  flex-direction: column;
  font-variant-numeric: tabular-nums;
}

.time {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.1;
}

.dash {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.1;
  color: var(--ink-mute);
}

.rt {
  font-size: 14px;
  font-weight: 600;
}

.rt.ontime {
  color: var(--green-dark);
}

.rt.late {
  color: var(--red);
}

.rt.early {
  color: var(--blue-dark);
}

.meta {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  margin-left: auto;
  text-align: right;
}

.duration {
  font-size: 16px;
  font-weight: 700;
}

.transfers {
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
}

/* ---- proportional bar ---- */
.bar {
  display: flex;
  align-items: center;
  gap: 3px;
  height: 26px;
  /* long connections: swipe sideways to see every ride */
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}

.bar::-webkit-scrollbar {
  display: none;
}

.bar-ride {
  position: relative;
  flex-basis: 0;
  /* short rides still show their line */
  min-width: max-content;
  height: 24px;
  padding: 0 6px;
  border-radius: 8px;
  overflow: hidden;
  font-size: 12px;
  font-weight: 700;
  line-height: 22px;
  text-align: center;
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* running right now */
.bar-ride.live {
  padding-right: 14px;
}

.bar-ride.live::after {
  content: '';
  position: absolute;
  top: 8px;
  right: 5px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #fff;
  animation: blink 1.6s ease-in-out infinite;
}

.bar-gap {
  flex-basis: 0;
  min-width: 8px;
  height: 0;
  border-top: 3px dotted var(--line-dark);
}

.info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-soft);
}

.first {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* how late it usually gets there, at the end of the row */
.usual {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  margin-left: auto;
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

.warn {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--red-soft);
  color: var(--red-dark);
  font-size: 13px;
  font-weight: 600;
}

.changed {
  color: var(--red);
  font-weight: 600;
}

.card.cancelled .time {
  color: var(--ink-mute);
  text-decoration: line-through;
}

@keyframes blink {
  50% {
    opacity: 0.25;
  }
}

/* ---- details ---- */
.details {
  list-style: none;
  margin: 0;
  padding: 4px 16px 16px;
  border-top: 1px solid var(--line);
}

.ride {
  --time-w: 50px;
  --rail-x: calc(var(--time-w) + 12px);
  position: relative;
  padding: 6px 0;
}

/* the line connecting departure and arrival of a ride */
.ride::before {
  content: '';
  position: absolute;
  left: calc(var(--rail-x) + 5px);
  top: 26px;
  bottom: 26px;
  width: 6px;
  border-radius: 3px;
  background: var(--accent);
}

.stop-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 40px;
}

.t {
  display: flex;
  flex-direction: column;
  width: var(--time-w);
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  font-size: 16px;
  line-height: 1.15;
}

.t .rt {
  font-size: 13px;
}

.t.small {
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
}

.sched.strike {
  color: var(--ink-mute);
  text-decoration: line-through;
}

.node {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  margin-left: 2px;
  border-radius: 50%;
  border: 4px solid var(--accent);
  background: var(--surface);
  z-index: 1;
}

.stop-name {
  flex: 1;
  min-width: 0;
  font-weight: 700;
  font-size: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.track {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 8px;
  background: var(--surface-soft);
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-soft);
}

.track.changed {
  background: var(--red-soft);
  color: var(--red-dark);
}

.ride-body {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 0 8px calc(var(--rail-x) + 28px);
}

.ride-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  width: 100%;
}

.headsign {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  font-size: 15px;
}

.ride-sub {
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
}

.warn-line {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--red-dark);
}

/* running right now: follow it live, as a small icon next to the line */
.live-btn {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--green) 45%, transparent);
  background: var(--green-soft);
  color: var(--green-dark);
}

.live-btn svg {
  width: 18px;
  height: 18px;
}

.stops-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px 4px 2px;
  border: 0;
  border-radius: 8px;
  background: none;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-soft);
}

/* a line of its own above the stops */
.usual-btn {
  display: flex;
  text-align: left;
}

.usual-btn svg {
  flex-shrink: 0;
}

.stops-toggle:hover {
  background: var(--surface-soft);
}

.stops-toggle svg {
  width: 16px;
  height: 16px;
  transition: transform 150ms ease;
}

.stops-toggle svg.open {
  transform: rotate(90deg);
}

.intermediate {
  list-style: none;
  margin: 0 0 0 calc(-1 * (var(--rail-x) + 28px));
  padding: 0;
  width: calc(100% + var(--rail-x) + 28px);
}

.intermediate li {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 30px;
}

.intermediate li.cancelled .mid-name {
  color: var(--ink-mute);
  text-decoration: line-through;
}

.mini-node {
  width: 10px;
  height: 10px;
  flex-shrink: 0;
  margin-left: 5px;
  margin-right: 3px;
  border-radius: 50%;
  background: var(--surface);
  border: 3px solid var(--accent);
  z-index: 1;
}

.mid-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 500;
}

/* a via stop the connection passes through without changing */
.intermediate li.via .mid-name {
  font-weight: 700;
  color: var(--blue-dark);
}

.intermediate li.via .mini-node {
  background: var(--accent);
}

.gap-step {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 4px 0;
  padding: 10px 12px;
  border-radius: 14px;
  background: var(--surface-soft);
  font-size: 14px;
  font-weight: 400;
  color: var(--ink-soft);
}

.gap-step b {
  font-weight: 600;
  color: var(--ink);
}

.gap-step svg {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

.gap-step.tight {
  background: var(--red-soft);
  color: var(--red-dark);
}

.gap-step.tight b {
  color: var(--red-dark);
}

.walk-to {
  font-weight: 400;
}

/* ---- remember the connection ---- */
.saved-mark {
  display: inline-grid;
  flex-shrink: 0;
  color: var(--blue-dark);
}

.saved-mark svg {
  width: 18px;
  height: 18px;
  fill: currentColor;
}

.save-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  margin: 8px 0 8px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
}

.save-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 42px;
  padding: 0;
  border-radius: 14px;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--blue-dark);
}

.save-btn svg {
  width: 18px;
  height: 18px;
}

.save-btn.on {
  background: var(--blue-soft);
  border-color: color-mix(in srgb, var(--blue) 45%, transparent);
}

.save-btn.on svg {
  fill: currentColor;
}

.ticket-btn {
  text-decoration: none;
}

.ticket-btn:active {
  background: var(--surface-soft);
}

.pick-btn {
  min-height: 42px;
  padding: 0 14px;
  font-size: 14px;
}

.pick-btn svg {
  width: 18px;
  height: 18px;
}
</style>
