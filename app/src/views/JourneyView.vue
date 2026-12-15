<script setup lang="ts">
import { firstAlightIndex } from '@shared/checkin'
import { RAIL_MODE_GROUPS } from '@shared/modes'
import type { Journey, JourneyStop, JourneyTransitLeg, JourneyWalkLeg, TripDetails, TripStop } from '@shared/types'
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AlightSheet from '@/components/AlightSheet.vue'
import AlternativesSheet from '@/components/AlternativesSheet.vue'
import Icon from '@/components/Icon.vue'
import LineBadge from '@/components/LineBadge.vue'
import { chatUnread } from '@/composables/useChat'
import { checkin, endCheckin, startCheckin as checkInTo } from '@/composables/useCheckin'
import {
  activeJourney,
  currentJourney,
  endJourney,
  followCheckin,
  followJourney,
  journeyNow,
  journeyPos,
  journeyProblems,
  journeyTrips,
  journeyViewOpen,
} from '@/composables/useJourney'
import { plannerTab } from '@/composables/usePlanner'
import { savedJourneys, type SavedJourney } from '@/composables/useSavedJourneys'
import { toast } from '@/composables/useToast'
import { following, tripProgress } from '@/composables/useTrip'
import { formatDistance, modeLabel } from '@/i18n'
import { fetchTrip } from '@/lib/api'
import { formatDay, formatDuration, formatTime, sameDay, serverNow } from '@/lib/clock'
import { alternativesAfter, changeTimes, findStop, isRide, journeyGuide, shiftedTail, suggestedAlights, type JourneyIssue } from '@/lib/journey'
import { mapsNavLink } from '@/lib/navigation'
import { normalize } from '@/lib/recents'
import { MODE_STYLE, splitLineName } from '@/lib/theme'

/** Third tab: the journey you are on, live – changes, where you are and what goes wrong. */
const { t } = useI18n()
const router = useRouter()

onMounted(() => (journeyViewOpen.value = true))
onBeforeUnmount(() => (journeyViewOpen.value = false))

const a = activeJourney
const j = currentJourney
const now = journeyNow

const tail = computed(() => (j.value && a.value ? shiftedTail(j.value, a.value.tail) : null))
const tailSeconds = computed(() => (a.value?.tail ? a.value.tail.arr - a.value.tail.dep : 0))
const ended = computed(() => journeyPos.value?.kind === 'end' && !a.value?.incomplete)
const realtime = computed(() => !!j.value?.legs.some((l) => isRide(l) && l.realtime))

/* ---- header: where to, when ---- */

/** at the goal; unknown while the way there is missing */
const arrival = computed(() => {
  const jj = j.value
  if (!jj || a.value?.incomplete) return null
  return { time: jj.arr + tailSeconds.value, scheduled: jj.scheduledArr + tailSeconds.value }
})

function delayClass(actual: number | null, scheduled: number | null): string {
  if (actual == null || scheduled == null || !realtime.value) return ''
  const min = Math.round((actual - scheduled) / 60)
  return min <= -1 ? 'early' : min >= 1 ? 'late' : 'ontime'
}

const remaining = computed(() => {
  const arr = arrival.value?.time
  return arr != null && arr > now.value ? formatDuration(arr - now.value) : null
})

/* ---- status: one line, the worst first ---- */

const lineName = (line: string | null) => (line ? splitLineName(line).line : '')

function issueText(i: JourneyIssue): string {
  return t(`current.issue.${i.kind}`, { line: lineName(i.line), place: i.place ?? '', track: i.track ?? '', n: i.minutes ?? 0 })
}

/** the way on from the last ride to the goal is missing (no connection found after a change) */
const gap = computed(() => journeyProblems.value.find((i) => i.kind === 'gap') ?? null)

/** how the rest is going, with the way to other connections: after the ride you are on */
const status = computed(() => {
  const top = journeyProblems.value[0]
  if (top) return { cls: top.severity, icon: 'alert' as const, text: issueText(top), more: journeyProblems.value.length - 1 }
  // timetable data only: nothing to tell, no line
  if (!realtime.value) return null
  return { cls: 'ok', icon: 'check' as const, text: t('current.ok'), more: 0 }
})

/* ---- the course of the journey ---- */

type Row =
  | { kind: 'walk'; key: string; leg: JourneyWalkLeg; place: string | null; to: boolean; past: boolean }
  | { kind: 'ride'; key: string; index: number; leg: JourneyTransitLeg; past: boolean; current: boolean; issue: JourneyIssue | null }
  | {
      kind: 'change'
      key: string
      index: number
      seconds: number
      /** on foot to the next ride, and how far if known */
      walk: number
      distance: number | null
      at: string
      past: boolean
      current: boolean
      issue: JourneyIssue | null
    }

const departed = (s: JourneyStop) => (s.time ?? s.scheduled ?? 0) <= now.value
const issueAt = (leg: number, kinds: JourneyIssue['kind'][]) => journeyProblems.value.find((i) => i.leg === leg && kinds.includes(i.kind)) ?? null

// the goal gets its own row only when it is not already the last ride's stop
const showGoal = computed(() => !!gap.value || rows.value[rows.value.length - 1]?.kind !== 'ride')

const rows = computed<Row[]>(() => {
  const jj = j.value
  const pos = journeyPos.value
  if (!jj || !pos) return []
  const out: Row[] = []
  // before where you are (checked in to a later ride, say): done, whatever the clock says
  const behind = (i: number) => pos.kind === 'end' || ((pos.kind === 'ride' || pos.kind === 'change') && i < pos.leg)
  let prev: number | null = null
  let walks: { leg: JourneyWalkLeg; i: number }[] = []
  jj.legs.forEach((leg, i) => {
    if (leg.kind === 'walk') {
      walks.push({ leg, i })
      return
    }
    if (prev === null) {
      // to the first stop: from the address searched from
      for (const w of walks) out.push({ kind: 'walk', key: `w${w.i}`, leg: w.leg, place: w.leg.from ?? a.value?.fromLabel ?? null, to: false, past: departed(leg.from) })
    } else {
      const c = changeTimes(jj, prev, i)
      const at = (jj.legs[prev] as JourneyTransitLeg).to.name
      const distance = walks.length && walks.every((w) => w.leg.distance != null) ? walks.reduce((m, w) => m + w.leg.distance!, 0) : null
      out.push({
        kind: 'change',
        key: `c${i}`,
        index: i,
        seconds: c.available,
        walk: c.needed,
        distance,
        at,
        past: behind(i) || departed(leg.from),
        current: pos.kind === 'change' && pos.leg === i,
        issue: issueAt(i, ['missed', 'tight']),
      })
    }
    walks = []
    prev = i
    out.push({
      kind: 'ride',
      key: `r${i}`,
      index: i,
      leg,
      past: behind(i) || (departed(leg.to) && !(pos.kind === 'ride' && pos.leg === i)),
      current: pos.kind === 'ride' && pos.leg === i,
      issue: issueAt(i, ['cancelled', 'skipped', 'track']),
    })
  })
  // walks after the last ride, still inside the journey (to its goal)
  for (const w of walks) out.push({ kind: 'walk', key: `w${w.i}`, leg: w.leg, place: w.leg.to, to: true, past: w.leg.arr <= now.value })
  if (tail.value && !a.value?.incomplete) {
    out.push({ kind: 'walk', key: 'tail', leg: tail.value, place: a.value?.toLabel ?? null, to: true, past: tail.value.arr <= now.value })
  }
  return out
})

/* ---- on top of the course: what to do now ---- */

const guide = computed(() => {
  const jj = j.value
  const pos = journeyPos.value
  if (!jj || !pos || a.value?.incomplete) return null
  return journeyGuide(jj, pos, now.value, checkin.value?.tripId ?? null, tail.value)
})

/** "10 min", at least a minute */
const inTime = (seconds: number) => formatDuration(Math.max(60, seconds))
const rideAt = (i: number) => j.value?.legs[i] as JourneyTransitLeg

/** The way there in Google Maps: to the spot of the stop from the vehicle's live data if loaded, else by its name. */
function navLink(leg: JourneyTransitLeg): string {
  const trip = journeyTrips.value[leg.tripId]
  const stop = trip ? trip.stops[findStop(trip.stops, leg.from, 'dep')] : undefined
  return mapsNavLink({ name: leg.from.name, lat: stop?.lat, lon: stop?.lon })
}

/** Title, one sentence, the vehicle that matters next and whether to offer the check-in (and to ask about it). */
const guideView = computed(() => {
  const g = guide.value
  if (!g) return null
  if (g.kind === 'walk') {
    return { title: t('current.guide.almost'), text: t('current.guide.walkLeft', { walk: walkText(tail.value!), place: a.value?.toLabel ?? '' }), ride: null, change: null, checkin: null, ask: false }
  }
  const leg = rideAt(g.ride)
  const line = lineName(leg.line)
  if (g.kind === 'start') {
    const title =
      g.leaveIn >= 60
        ? t('current.guide.startsIn', { duration: formatDuration(g.leaveIn) })
        : g.departsIn >= 60
          ? t('current.guide.departsIn', { duration: formatDuration(g.departsIn) })
          : t('current.now.departsNow')
    const stop = leg.from.name
    const text = g.boarding
      ? t('current.guide.board', { stop })
      : g.setOff
        ? t('current.guide.setOff', { stop })
        : t('current.guide.from', { stop })
    return { title, text, ride: leg, change: null, checkin: g.boarding ? leg : null, ask: true, line }
  }
  if (g.kind === 'change') {
    const text = g.departsIn >= 60 ? t('current.guide.nextIn', { duration: formatDuration(g.departsIn) }) : t('current.now.departsNow')
    return { title: t('current.guide.change', { stop: g.at }), text, ride: leg, change: null, checkin: g.boarding ? leg : null, ask: true, line }
  }
  const next = g.next === null ? null : rideAt(g.next)
  const change = next ? changeView(g.ride, g.next!) : null
  const text = next
    ? t('current.guide.changeIn', { duration: inTime(g.in), stop: g.at })
    : t('current.guide.arriveIn', { duration: inTime(g.in), stop: g.at })
  const after = !next && tail.value ? t('current.guide.thenWalk', { walk: walkText(tail.value), place: a.value?.toLabel ?? '' }) : null
  return {
    title: g.checkedIn ? t('current.guide.checkedIn') : t('current.guide.sitIn', { line }),
    text: after ? `${text} ${after}` : text,
    ride: null,
    change,
    checkin: g.checkedIn || leg.cancelled ? null : leg,
    ask: false,
    line,
  }
})

/** The change after the ride you are on: from which track to which, and how long you have. */
function changeView(prev: number, next: number) {
  const a = rideAt(prev)
  const b = rideAt(next)
  const track = (leg: JourneyTransitLeg, s: JourneyStop) =>
    s.track ? t(RAIL_MODE_GROUPS.has(leg.mode) ? 'common.track' : 'common.bay', { track: s.track }) : null
  const issue = issueAt(next, ['missed', 'tight'])
  return {
    from: track(a, a.to),
    fromChanged: a.to.trackChanged,
    to: track(b, b.from),
    toChanged: b.from.trackChanged,
    time:
      issue?.kind === 'missed'
        ? t('current.guide.changeMissed')
        : t('current.guide.changeTime', { duration: formatDuration(Math.max(0, changeTimes(j.value!, prev, next).available)) }),
    issue: issue?.kind ?? null,
  }
}

function departsText(s: JourneyStop): string {
  const left = (s.time ?? s.scheduled ?? now.value) - now.value
  return left < 60 ? t('current.now.departsNow') : t('current.now.departsIn', { duration: formatDuration(left) })
}

/** On a ride: the next stop on the way (from the stops of the ride, with live times). */
function nextStop(leg: JourneyTransitLeg): { text: string; time: number | null } {
  if (!departed(leg.from)) return { text: departsText(leg.from), time: null }
  const stop = [...leg.intermediate, leg.to].find((s) => (s.time ?? s.scheduled ?? 0) > now.value) ?? leg.to
  return { text: t('current.now.nextStop', { stop: stop.name }), time: stop.time ?? stop.scheduled }
}

const viaNames = computed(() => new Set((a.value?.via ?? []).map(normalize)))

/* ---- times and tracks ---- */

function times(s: JourneyStop) {
  const late = delayClass(s.time, s.scheduled)
  return { scheduled: formatTime(s.scheduled ?? s.time), actual: late && late !== 'ontime' ? formatTime(s.time) : null, cls: late }
}

const walkText = (w: JourneyWalkLeg) => walkFor(w.arr - w.dep, w.distance)

function walkFor(seconds: number, distance: number | null): string {
  const duration = formatDuration(seconds)
  return distance ? t('journey.walkDistance', { duration, distance: formatDistance(distance) }) : t('journey.walk', { duration })
}

/* ---- a ride or change picked in the course: its actions, like the ride you are on ---- */

type PickRow = Extract<Row, { kind: 'ride' | 'change' }>

/**
 * One pick at a time, by kind, index and the vehicle of the ride (for a change: the ride it leads to):
 * a journey that changes (another connection taken) drops the selection.
 */
const selected = ref<string | null>(null)
const pickKey = (r: PickRow) => `${r.kind}:${r.index}:${rideAt(r.index).tripId}`
/** only what is still ahead; not the ride you are on either (its actions show anyway) */
const selectable = (r: PickRow) => !r.past && !(r.kind === 'ride' && r.current)
const isSelected = (r: PickRow) => selectable(r) && selected.value === pickKey(r)

/** A tap anywhere on a ride or change selects it (again: unselects), except on its own buttons. */
function onPick(r: PickRow, e: MouseEvent) {
  if (!selectable(r)) return
  const button = (e.target as Element).closest('button')
  if (button && !button.classList.contains('pick-head')) return
  selected.value = isSelected(r) ? null : pickKey(r)
}

const openStops = reactive(new Set<number>())
function toggleStops(i: number) {
  if (openStops.has(i)) openStops.delete(i)
  else openStops.add(i)
}

/* ---- actions ---- */

/** the ride the alternatives come after; none checked in to the last ride to the goal */
const altAfter = computed(() => {
  const jj = j.value
  const pos = journeyPos.value
  return jj && pos ? alternativesAfter(jj, pos, checkin.value?.tripId ?? null, a.value?.incomplete) : null
})

/**
 * The status line with the way to the alternatives (on top, under the guide) shows for that ride, unless a change
 * follows that offers its own (once picked). Kept when the ride itself fails (falls out, does not stop): then only planning from where you are helps.
 */
const statusAfter = computed(() => {
  const at = altAfter.value
  if (at == null) return null
  const next = rows.value[rows.value.findIndex((r) => r.kind === 'ride' && r.index === at) + 1]
  if (next?.kind !== 'change' || next.past) return at
  return journeyProblems.value.some((i) => i.leg === at && (i.kind === 'cancelled' || i.kind === 'skipped')) ? at : null
})

/** a bar beside a change or walk runs on to the stop below, unless another bar or the missing way on comes next */
function openEnd(ri: number): boolean {
  const next = rows.value[ri + 1]
  return next ? next.kind !== 'ride' : !!gap.value
}

const altOpen = ref(false)
/** the ride a change leads to, when the alternatives are asked for at that change; null = from where you are */
const altAt = ref<number | null>(null)
let altOpener: HTMLElement | null = null

function openAlternatives(e: MouseEvent, at: number | null = null) {
  altOpener = e.currentTarget as HTMLElement
  altAt.value = at
  altOpen.value = true
}

function closeAlternatives() {
  altOpen.value = false
  altOpener?.focus()
}

/** A vehicle counts as on its way shortly before it leaves its first stop. */
const LIVE_LEAD_SECONDS = 120
const isLive = (leg: JourneyTransitLeg) =>
  !leg.cancelled && leg.runStart != null && leg.runEnd != null && now.value >= leg.runStart - LIVE_LEAD_SECONDS && now.value <= leg.runEnd

function showOnMap(tripId: string) {
  altOpen.value = false
  void router.push({ name: 'trip', params: { id: tripId } })
  following.value = true
}

function end() {
  endJourney()
  toast(t('current.ended'))
}

/* ---- check-in on the vehicles that are on their way ---- */

const checkedIn = (leg: JourneyTransitLeg) => checkin.value?.tripId === leg.tripId

/** Checked in to a vehicle that is no ride of the journey (e.g. one from before it was picked). */
const otherCheckin = computed(() => {
  const c = checkin.value
  if (!c || !j.value || j.value.legs.some((l) => isRide(l) && l.tripId === c.tripId)) return null
  return c
})

interface CheckinPick {
  trip: TripDetails
  /** the stop the vehicle is at or has last left: where the ride starts in the history */
  board: number
  /** stops still ahead of the vehicle */
  options: { stop: TripStop; index: number }[]
  /** where the journey gets off it */
  suggested: number[]
}

/** kept after closing, so the sheet can slide out */
const checkinPick = shallowRef<CheckinPick | null>(null)
const pickOpen = ref(false)
/** trip id whose live data is loading for the check-in */
const loadingTrip = ref<string | null>(null)
let checkinButton: HTMLElement | null = null

/**
 * Checked in: checks out. Else checks in up to where the journey gets off; only
 * if that stop is not ahead of the vehicle (any more) it asks where to get off.
 */
async function onCheckin(leg: JourneyTransitLeg, e: MouseEvent) {
  if (checkedIn(leg)) {
    void endCheckin('user')
    return
  }
  if (loadingTrip.value) return
  checkinButton = e.currentTarget as HTMLElement
  let trip: TripDetails | undefined = journeyTrips.value[leg.tripId]
  if (!trip) {
    loadingTrip.value = leg.tripId
    trip = await fetchTrip(leg.tripId).catch(() => undefined)
    loadingTrip.value = null
    if (!trip) {
      toast(t('current.followFailed'))
      return
    }
  }
  const progress = tripProgress(trip, serverNow())
  const from = firstAlightIndex(progress)
  const options = progress.finished
    ? []
    : trip.stops.map((stop, index) => ({ stop, index })).filter(({ stop, index }) => index >= from && !stop.cancelled)
  // where the vehicle is or was last; not yet at the stop the journey boards it: from there
  const boarding = findStop(trip.stops, leg.from, 'dep')
  const board = Math.max(from - 1, boarding)
  const alight = findStop(trip.stops, leg.to, 'arr', board + 1)
  if (options.some((o) => o.index === alight)) {
    await checkInTo(trip, alight, board)
    return
  }
  const suggested = a.value && j.value ? suggestedAlights(j.value, a.value.goal, trip.id, options, now.value) : []
  checkinPick.value = { trip, board: from - 1, options, suggested }
  pickOpen.value = true
}

function closeCheckinPick() {
  pickOpen.value = false
  checkinButton?.focus()
}

async function pickAlight(index: number) {
  const p = checkinPick.value
  if (!p) return
  closeCheckinPick()
  await checkInTo(p.trip, index, p.board)
}

/* ---- no journey yet: pick one ---- */

const pickable = computed(() =>
  savedJourneys.value.filter((s) => s.journey.legs.some(isRide) && Math.max(s.journey.arr, s.journey.scheduledArr) > now.value),
)

function startSaved(s: SavedJourney) {
  followJourney(s.journey, s)
}

const rideLines = (jj: Journey) => jj.legs.filter(isRide)

/** to the planner's search, even if it was left on the saved connections */
function searchConnection() {
  plannerTab.value = 'search'
  void router.push({ name: 'planner' })
}

const loadingCheckin = ref(false)
async function startCheckin() {
  const c = checkin.value
  if (!c || loadingCheckin.value) return
  loadingCheckin.value = true
  const ok = await followCheckin(c)
  loadingCheckin.value = false
  if (!ok) toast(t('current.followFailed'))
}
</script>

<template>
  <section class="page" :aria-label="t('current.title')">
    <div class="inner">
      <template v-if="a && j">
        <header class="head">
          <div class="head-text">
            <h1>{{ t('current.heading', { place: a.toLabel }) }}</h1>
            <p v-if="arrival" class="sub">
              <i18n-t keypath="current.arrival" tag="span" scope="global" class="nowrap">
                <template #time>
                  <b :class="delayClass(arrival.time, arrival.scheduled)">{{ formatTime(arrival.time) }}</b>
                  <s v-if="delayClass(arrival.time, arrival.scheduled) === 'late'" class="was">{{ formatTime(arrival.scheduled) }}</s>
                </template>
              </i18n-t>
              <span v-if="remaining" class="nowrap"> · {{ t('current.remaining', { duration: remaining }) }}</span>
            </p>
          </div>
          <!-- the whole journey with its stations and changes on the map -->
          <button
            class="map-open"
            type="button"
            :title="t('journeyMap.openTitle')"
            :aria-label="t('journeyMap.openTitle')"
            @click="router.push({ name: 'journeyMap' })"
          >
            <Icon name="map" />
          </button>
        </header>

        <button v-if="otherCheckin" class="checked-other" type="button" @click="showOnMap(otherCheckin.tripId)">
          <LineBadge :mode="otherCheckin.mode" :line="otherCheckin.line" size="sm" />
          <span class="checked-other-text">{{ t('current.checkedIn', { stop: otherCheckin.alightName }) }}</span>
          <Icon name="chevron" class="chev" />
        </button>

        <ol class="course">
          <li v-if="guideView" class="guide">
            <p class="guide-title"><span class="pulse" />{{ guideView.title }}</p>
            <p class="guide-text">{{ guideView.text }}</p>
            <p v-if="guideView.change" class="guide-ride guide-change">
              <span class="guide-then">{{ t('current.guide.then') }}</span>
              <template v-if="guideView.change.from || guideView.change.to">
                <span class="track" :class="{ changed: guideView.change.fromChanged }">{{ guideView.change.from ?? '?' }}</span>
                <span class="guide-arrow" aria-hidden="true">→</span>
                <span class="track" :class="{ changed: guideView.change.toChanged }">{{ guideView.change.to ?? '?' }}</span>
              </template>
              <b class="guide-time" :class="{ late: guideView.change.issue }">{{ guideView.change.time }}</b>
            </p>
            <!-- the next departure: where to (track), when, and the way there -->
            <div v-if="guideView.ride" class="dep">
              <div v-if="guideView.ride.from.track" class="dep-track" :class="{ changed: guideView.ride.from.trackChanged }">
                <span class="dep-track-label">{{ t(RAIL_MODE_GROUPS.has(guideView.ride.mode) ? 'current.guide.trackLabel' : 'current.guide.bayLabel') }}</span>
                <span class="dep-track-no">{{ guideView.ride.from.track }}</span>
              </div>
              <div class="dep-info">
                <p class="dep-time-row">
                  <b class="dep-time" :class="delayClass(guideView.ride.from.time, guideView.ride.from.scheduled)">{{ formatTime(guideView.ride.from.time ?? guideView.ride.from.scheduled) }}</b>
                  <s v-if="delayClass(guideView.ride.from.time, guideView.ride.from.scheduled) === 'late'" class="was">{{ formatTime(guideView.ride.from.scheduled) }}</s>
                  <span v-if="guideView.ride.from.trackChanged" class="dep-changed">{{ t('current.guide.trackChanged') }}</span>
                </p>
                <p class="dep-line">
                  <LineBadge :mode="guideView.ride.mode" :line="guideView.ride.line" size="sm" />
                  <span class="guide-headsign">{{ guideView.ride.headsign ? `→ ${guideView.ride.headsign}` : modeLabel(guideView.ride.mode) }}</span>
                </p>
                <p class="dep-stop">{{ guideView.ride.from.name }}</p>
              </div>
              <a
                class="dep-nav"
                :href="navLink(guideView.ride)"
                target="_blank"
                rel="noopener noreferrer"
                :title="t('current.guide.navigateTitle', { stop: guideView.ride.from.name })"
                :aria-label="t('current.guide.navigateTitle', { stop: guideView.ride.from.name })"
              >
                <Icon name="navigate" />
                <span>{{ t('current.guide.navigate') }}</span>
              </a>
            </div>
            <div v-if="guideView.checkin" class="guide-action">
              <span v-if="guideView.ask" class="guide-ask">{{ t('current.guide.sitIn', { line: guideView.line }) }}</span>
              <button
                class="btn btn-blue guide-checkin"
                type="button"
                :disabled="loadingTrip === guideView.checkin.tripId"
                @click="onCheckin(guideView.checkin, $event)"
              >
                <Icon :name="loadingTrip === guideView.checkin.tripId ? 'spinner' : 'checkin'" />
                {{ t('trip.checkIn') }}
              </button>
            </div>
          </li>
          <li v-else-if="ended" class="guide">
            <p class="guide-title arrived"><Icon name="check" />{{ t('current.arrived') }}</p>
          </li>

          <!-- how the rest is going, and the way to other connections for it: on top, under what to do now -->
          <li v-if="statusAfter != null && status" class="alt">
            <button class="status" :class="status.cls" type="button" aria-haspopup="dialog" @click="openAlternatives($event)">
              <Icon :name="status.icon" class="status-icon" />
              <span class="status-text">{{ status.text }}</span>
              <span v-if="status.more" class="more">{{ t('current.more', { n: status.more }) }}</span>
              <span class="status-action">
                {{ t('current.alternatives') }}
                <Icon name="chevron" />
              </span>
            </button>
          </li>

          <template v-for="(r, ri) in rows" :key="r.key">
            <!-- walks and changes look like rides: a bar beside them, dotted while on foot -->
            <li v-if="r.kind === 'walk'" class="bar-row dotted" :class="{ past: r.past, open: openEnd(ri) }">
              <p class="bar-walk">
                <Icon name="walk" />
                <span>
                  <b>{{ walkText(r.leg) }}</b>
                  <template v-if="r.place"> · {{ r.to ? t('journey.walkTo', { place: r.place }) : t('journey.walkFrom', { place: r.place }) }}</template>
                </span>
              </p>
            </li>

            <li
              v-else-if="r.kind === 'change'"
              class="bar-row change"
              :class="[{ past: r.past, current: r.current, selected: isSelected(r), dotted: r.walk > 0, open: openEnd(ri) }, r.issue?.severity]"
              @click="onPick(r, $event)"
            >
              <component
                :is="selectable(r) ? 'button' : 'p'"
                class="bar-title pick-head"
                v-bind="selectable(r) ? { type: 'button', 'aria-expanded': isSelected(r) } : {}"
              >
                <Icon v-if="r.issue" name="alert" />
                <span>
                  <b>{{ r.issue ? issueText(r.issue) : viaNames.has(normalize(r.at)) ? t('journey.stayAt', { place: r.at }) : t('journey.transfer') }}</b>
                  <template v-if="r.seconds > 0"> · {{ formatDuration(r.seconds) }}</template>
                </span>
              </component>
              <p v-if="r.walk" class="bar-walk">
                <Icon name="walk" />
                {{ walkFor(r.walk, r.distance) }}
              </p>

              <!-- picked: plan the rest anew from this change on, like from a picked ride -->
              <div v-if="isSelected(r)" class="ride-actions picked">
                <button class="act alt-act" type="button" aria-haspopup="dialog" @click="openAlternatives($event, r.index)">
                  <Icon name="search" />
                  {{ t('current.findAlternative') }}
                </button>
              </div>
            </li>

            <li
              v-else
              class="ride"
              :class="{ past: r.past, current: r.current, selected: isSelected(r), cancelled: r.leg.cancelled }"
              :style="{ '--accent': MODE_STYLE[r.leg.mode].color }"
              @click="onPick(r, $event)"
            >
              <div class="stop-row">
                <span v-for="tm in [times(r.leg.from)]" :key="0" class="t">
                  <span :class="{ strike: r.leg.from.cancelled }">{{ tm.scheduled }}</span>
                  <span v-if="tm.actual" class="rt" :class="tm.cls">{{ tm.actual }}</span>
                </span>
                <span class="node" />
                <span class="stop-name">{{ r.leg.from.name }}</span>
                <span v-if="r.leg.from.track" class="track" :class="{ changed: r.leg.from.trackChanged }">
                  {{ t('common.track', { track: r.leg.from.track }) }}
                </span>
              </div>

              <div class="ride-body">
                <component
                  :is="selectable(r) ? 'button' : 'div'"
                  class="ride-head pick-head"
                  v-bind="selectable(r) ? { type: 'button', 'aria-expanded': isSelected(r) } : {}"
                >
                  <LineBadge :mode="r.leg.mode" :line="r.leg.line" size="sm" />
                  <span class="headsign">{{ r.leg.headsign ? `→ ${r.leg.headsign}` : modeLabel(r.leg.mode) }}</span>
                </component>
                <p v-if="checkin && checkedIn(r.leg)" class="checked-in">
                  <Icon name="checkin" />
                  {{ t('current.checkedInLeg') }}
                </p>
                <p v-if="r.issue && r.issue.kind !== 'track'" class="warn-line">
                  <Icon name="alert" />
                  {{ issueText(r.issue) }}
                </p>
                <p v-if="r.current" class="now-line">
                  <span class="pulse" />
                  <span>
                    {{ nextStop(r.leg).text }}
                    <template v-if="nextStop(r.leg).time"> · {{ formatTime(nextStop(r.leg).time) }}</template>
                  </span>
                </p>
                <button
                  v-if="r.leg.intermediate.length"
                  class="stops-toggle"
                  type="button"
                  :aria-expanded="openStops.has(r.index)"
                  @click="toggleStops(r.index)"
                >
                  <Icon name="chevron" :class="{ open: openStops.has(r.index) }" />
                  {{ t('journey.stops', r.leg.intermediate.length) }}
                </button>
                <ul v-if="openStops.has(r.index)" class="intermediate">
                  <li v-for="(m, mi) in r.leg.intermediate" :key="mi" :class="{ past: departed(m), cancelled: m.cancelled }">
                    <span class="t small">{{ formatTime(m.time ?? m.scheduled) }}</span>
                    <span class="mini-node" />
                    <span class="mid-name">{{ m.name }}</span>
                  </li>
                </ul>
              </div>

              <div class="stop-row">
                <span v-for="tm in [times(r.leg.to)]" :key="0" class="t">
                  <span :class="{ strike: r.leg.to.cancelled }">{{ tm.scheduled }}</span>
                  <span v-if="tm.actual" class="rt" :class="tm.cls">{{ tm.actual }}</span>
                </span>
                <span class="node" />
                <span class="stop-name">{{ r.leg.to.name }}</span>
                <span v-if="r.leg.to.track" class="track" :class="{ changed: r.leg.to.trackChanged }">
                  {{ t('common.track', { track: r.leg.to.track }) }}
                </span>
              </div>

              <!-- what to do on the ride you are on -->
              <div v-if="r.current" class="ride-actions">
                <button
                  class="act checkin"
                  :class="{ on: checkedIn(r.leg) }"
                  type="button"
                  :disabled="loadingTrip === r.leg.tripId || (!checkedIn(r.leg) && !isLive(r.leg))"
                  @click="onCheckin(r.leg, $event)"
                >
                  <Icon :name="loadingTrip === r.leg.tripId ? 'spinner' : 'checkin'" />
                  {{ checkedIn(r.leg) ? t('trip.checkOut') : t('trip.checkIn') }}
                </button>
                <button class="act map" type="button" :disabled="!isLive(r.leg)" @click="showOnMap(r.leg.tripId)">
                  <Icon name="follow" />
                  {{ t('nav.map') }}
                </button>
                <button
                  class="act chat"
                  type="button"
                  :disabled="!checkedIn(r.leg)"
                  :title="checkedIn(r.leg) ? t('chat.openTitle') : t('chat.notCheckedIn')"
                  @click="router.push({ name: 'chat' })"
                >
                  <Icon name="chat" />
                  {{ t('chat.open') }}
                  <span v-if="checkedIn(r.leg) && chatUnread" class="unread">{{ chatUnread > 9 ? '9+' : chatUnread }}</span>
                </button>
              </div>

              <!-- the same for a ride picked in the course -->
              <div v-else-if="isSelected(r)" class="ride-actions picked">
                <button
                  class="act checkin"
                  :class="{ on: checkedIn(r.leg) }"
                  type="button"
                  :disabled="loadingTrip === r.leg.tripId || (!checkedIn(r.leg) && !isLive(r.leg))"
                  @click="onCheckin(r.leg, $event)"
                >
                  <Icon :name="loadingTrip === r.leg.tripId ? 'spinner' : 'checkin'" />
                  {{ checkedIn(r.leg) ? t('trip.checkOut') : t('trip.checkIn') }}
                </button>
                <button class="act map" type="button" :disabled="!isLive(r.leg)" @click="showOnMap(r.leg.tripId)">
                  <Icon name="follow" />
                  {{ t('nav.map') }}
                </button>
                <button class="act alt-act" type="button" aria-haspopup="dialog" @click="openAlternatives($event, r.index)">
                  <Icon name="search" />
                  {{ t('current.findAlternative') }}
                </button>
                <button v-if="checkedIn(r.leg)" class="act chat" type="button" :title="t('chat.openTitle')" @click="router.push({ name: 'chat' })">
                  <Icon name="chat" />
                  {{ t('chat.open') }}
                  <span v-if="chatUnread" class="unread">{{ chatUnread > 9 ? '9+' : chatUnread }}</span>
                </button>
              </div>
            </li>
          </template>

          <li v-if="gap" class="step problem gap">
            <Icon name="alert" />
            <span class="step-text">
              <b>{{ issueText(gap) }}</b>
            </span>
            <button class="link" type="button" aria-haspopup="dialog" @click="openAlternatives($event)">{{ t('current.alternatives') }}</button>
          </li>

          <li v-if="showGoal" class="goal" :class="{ reached: ended }">
            <span class="t">
              <template v-if="arrival">
                <span>{{ formatTime(arrival.scheduled) }}</span>
                <span v-if="delayClass(arrival.time, arrival.scheduled) && delayClass(arrival.time, arrival.scheduled) !== 'ontime'" class="rt" :class="delayClass(arrival.time, arrival.scheduled)">
                  {{ formatTime(arrival.time) }}
                </span>
              </template>
            </span>
            <span class="goal-pin"><Icon name="pin" /></span>
            <span class="stop-name">{{ a.toLabel }}</span>
          </li>
        </ol>

        <button class="end-btn" type="button" @click="end">{{ t('current.end') }}</button>

        <AlternativesSheet :open="altOpen" :at="altAt" @close="closeAlternatives" @live="showOnMap" />
        <AlightSheet
          v-if="checkinPick"
          :open="pickOpen"
          :mode="checkinPick.trip.mode"
          :line="checkinPick.trip.line"
          :options="checkinPick.options"
          :other-line="checkin && checkin.tripId !== checkinPick.trip.id ? checkin.line : null"
          :suggested="checkinPick.suggested"
          @pick="pickAlight"
          @close="closeCheckinPick"
        />
      </template>

      <template v-else>
        <h1 class="title">{{ t('current.title') }}</h1>
        <div class="intro">
          <span class="intro-icon"><Icon name="journey" /></span>
          <p>{{ t('current.intro') }}</p>
        </div>

        <button v-if="checkin" class="pick" type="button" :disabled="loadingCheckin" @click="startCheckin">
          <LineBadge :mode="checkin.mode" :line="checkin.line" size="sm" />
          <span class="pick-text">
            <b>{{ checkin.headsign ? `→ ${checkin.headsign}` : modeLabel(checkin.mode) }}</b>
            <span>{{ t('current.checkedIn', { stop: checkin.alightName }) }}</span>
          </span>
          <span class="pick-action">
            <Icon v-if="loadingCheckin" name="spinner" />
            {{ t('current.followCheckin') }}
          </span>
        </button>

        <template v-if="pickable.length">
          <h2 class="section">{{ t('current.saved') }}</h2>
          <ul class="picks">
            <li v-for="s in pickable" :key="s.key">
              <button class="pick" type="button" @click="startSaved(s)">
                <span class="pick-text">
                  <b class="pick-times">
                    {{ formatTime(s.journey.scheduledDep) }} – {{ formatTime(s.journey.scheduledArr) }}
                    <span v-if="!sameDay(s.journey.dep, now)" class="pick-day">{{ formatDay(s.journey.dep, now) }}</span>
                  </b>
                  <span>{{ s.fromLabel }} → {{ s.toLabel }}</span>
                  <span class="pick-lines">
                    <LineBadge v-for="(l, li) in rideLines(s.journey)" :key="li" :mode="l.mode" :line="l.line" size="sm" />
                  </span>
                </span>
                <Icon name="chevron" class="chev" />
              </button>
            </li>
          </ul>
        </template>

        <button class="btn btn-primary search-btn" type="button" @click="searchConnection">
          <Icon name="search" />
          {{ t('current.search') }}
        </button>
      </template>
    </div>
  </section>
</template>

<style scoped>
.page {
  position: absolute;
  inset: 0;
  z-index: 45;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--surface-soft);
}

.inner {
  max-width: 720px;
  margin: 0 auto;
  padding: calc(var(--safe-top) + 12px) calc(var(--safe-right) + 12px) 24px calc(var(--safe-left) + 12px);
}

/* ---- header ---- */
.head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin: 6px 4px 12px;
}

.head-text {
  flex: 1;
  min-width: 0;
}

.map-open {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  margin-top: 2px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: var(--surface);
  color: var(--ink);
}

.map-open:hover {
  background: var(--surface-soft);
}

.map-open svg {
  width: 18px;
  height: 18px;
}

h1 {
  margin: 0;
  font-size: 26px;
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -0.01em;
}

.head h1 {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  font-size: 24px;
  overflow-wrap: anywhere;
}

.title {
  margin: 6px 4px 12px;
}

.nowrap {
  white-space: nowrap;
}

.sub {
  margin: 4px 0 0;
  font-size: 15px;
  font-weight: 500;
  color: var(--ink-soft);
}

.sub b {
  font-weight: 700;
  color: var(--ink);
}

.was {
  margin-left: 4px;
  color: var(--ink-mute);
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

/* ---- status, on top under the guide ---- */
.alt {
  margin: 0 0 10px;
}

.status {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  border: 0;
  border-radius: var(--radius);
  font-size: 14px;
  font-weight: 600;
  text-align: left;
}

.status-icon {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

.status-text {
  flex: 1;
  min-width: 0;
}

.status .more {
  flex-shrink: 0;
  padding: 1px 8px;
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 15%, transparent);
  font-size: 13px;
}

/* "Alternativen ›" at the end of the line */
.status-action {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  margin-left: 4px;
  padding-left: 10px;
  border-left: 2px solid color-mix(in srgb, currentColor 20%, transparent);
  font-size: 13px;
  font-weight: 700;
}

.status-action svg {
  width: 16px;
  height: 16px;
}

.status:active {
  transform: translateY(1px);
}

.status.ok {
  background: var(--green-soft);
  color: var(--green-dark);
}


.status.warning {
  background: var(--orange-soft);
  color: var(--orange-dark);
}

.status.problem {
  background: var(--red-soft);
  color: var(--red-dark);
}

/* ---- course ---- */
.course {
  --time-w: 50px;
  --rail-x: calc(var(--time-w) + 12px);
  list-style: none;
  margin: 0;
  padding: 8px 16px 12px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--line);
  background: var(--surface);
}

.past {
  opacity: 0.5;
}

.ride {
  position: relative;
  padding: 6px 0;
}

/* the line from where a ride is boarded to where it is left */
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

.ride.cancelled::before {
  background: repeating-linear-gradient(var(--accent) 0 6px, transparent 6px 12px);
}

.stop-row,
.goal {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 40px;
}

.t {
  display: flex;
  flex-direction: column;
  width: 50px;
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

.strike {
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
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
}

/* every ride but the one you are on can be picked */
.ride:not(.current, .past) {
  cursor: pointer;
}

button.ride-head:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  border-radius: 6px;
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

/* the vehicle you are checked in to */
.checked-in {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 5px 10px 5px 8px;
  border-radius: 12px;
  background: var(--blue-soft);
  color: var(--blue-dark);
  font-size: 13px;
  font-weight: 700;
}

.checked-in svg {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

/* checked in to a vehicle that is not part of the journey */
.checked-other {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  margin: 0 0 12px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--blue) 45%, transparent);
  border-radius: var(--radius);
  background: var(--blue-soft);
  color: var(--blue-dark);
  font-size: 14px;
  font-weight: 700;
  text-align: left;
}

.checked-other-text {
  flex: 1;
  min-width: 0;
}

.checked-other .chev {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.warn-line {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--red-dark);
}

.warn-line svg {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

/* where you are right now */
.now-line {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--green-dark);
}

.now-line b {
  font-weight: 700;
}

/* what to do now, on top of the course */
.guide {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 4px 0 8px;
  padding: 4px 2px 14px;
  border-bottom: 1px solid var(--line);
}

.guide p {
  margin: 0;
}

.guide-title {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 19px;
  font-weight: 700;
  line-height: 1.25;
  color: var(--ink);
}

.guide-title.arrived {
  color: var(--green-dark);
}

.guide-title.arrived svg {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

.guide-text {
  padding-left: 20px;
  font-size: 15px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--ink-soft);
}

.guide-ride {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding-left: 20px;
  font-size: 14px;
  font-weight: 600;
}

.guide-then {
  flex-shrink: 0;
  color: var(--ink-mute);
}

.guide-arrow {
  flex-shrink: 0;
  color: var(--ink-mute);
}

.guide-change .guide-time {
  margin-left: auto;
}

.guide-headsign {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.guide-time {
  flex-shrink: 0;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.dep {
  display: flex;
  align-items: stretch;
  gap: 12px;
  margin: 4px 0 0 20px;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface-soft);
}

.dep p {
  margin: 0;
}

/* the track like the sign on the platform */
.dep-track {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  min-width: 64px;
  padding: 6px 8px;
  border-radius: 10px;
  background: var(--blue-dark);
  color: #fff;
  line-height: 1;
}

.dep-track.changed {
  background: var(--red-dark);
}

.dep-track-label {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  opacity: 0.85;
}

.dep-track-no {
  margin-top: 4px;
  font-size: 28px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.dep-info {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  flex: 1;
  min-width: 0;
}

.dep-time-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 8px;
}

.dep-time {
  font-size: 24px;
  font-weight: 800;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}

.dep-changed {
  font-size: 13px;
  font-weight: 700;
  color: var(--red-dark);
}

.dep-line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 14px;
  font-weight: 600;
}

.dep-stop {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-mute);
}

.dep-nav {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  flex-shrink: 0;
  min-width: 64px;
  padding: 6px 8px;
  border-radius: 10px;
  background: var(--blue);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  text-decoration: none;
}

.dep-nav svg {
  width: 22px;
  height: 22px;
}

.guide-action {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-top: 4px;
  padding-left: 20px;
}

.guide-ask {
  font-size: 15px;
  font-weight: 700;
  color: var(--blue-dark);
}

.guide-checkin {
  min-height: 42px;
  padding: 0 14px;
  font-size: 14px;
}

.guide-checkin svg {
  width: 18px;
  height: 18px;
}

.ride.current .ride-body {
  position: relative;
}

/* the ride you are on stands out in a tinted box */
.ride.current {
  margin: 4px -10px;
  padding: 6px 10px 10px;
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--accent) 12%, var(--surface));
}

/* the rail ends at the alighting stop, above the buttons */
.ride.current::before {
  left: calc(var(--rail-x) + 15px);
  bottom: calc(10px + 8px + 44px + 20px);
}

/* a ride picked in the course: boxed like the one you are on, but only outlined in its colour */
.ride.selected {
  margin: 4px -10px;
  padding: 6px 10px 10px;
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--accent) 55%, transparent);
}

/* the rail ends at the alighting stop, above two rows of buttons */
.ride.selected::before {
  left: calc(var(--rail-x) + 15px);
  bottom: calc(10px + 8px + 44px + 8px + 44px + 20px);
}

/* two to a row: the labels are longer here */
.ride-actions.picked {
  grid-template-columns: repeat(2, 1fr);
}

.ride-actions.picked .act:last-child:nth-child(odd) {
  grid-column: span 2;
}

.ride-actions {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-top: 8px;
}

.act {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  padding: 0 8px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent);
  background: var(--surface);
  color: var(--ink);
  font-weight: 600;
  font-size: 14px;
  white-space: nowrap;
}

.act svg {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}

/* the main action, green like the check-in on the vehicle; light while checked in (then it checks out) */
.act.checkin {
  border-color: var(--green);
  background: var(--green);
  color: #fff;
}

.act.checkin.on {
  border-color: var(--green);
  background: var(--green-soft);
  color: var(--green-dark);
}

.act:disabled {
  opacity: 0.5;
}

.act .unread {
  position: absolute;
  top: -6px;
  right: -6px;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--red);
  color: #fff;
  font-size: 11px;
  line-height: 18px;
}

/* the dot sits on the rail of the current ride */
.ride.current .now-line .pulse {
  position: absolute;
  left: calc(var(--rail-x) + 1px);
  width: 14px;
  height: 14px;
  border: 3px solid var(--surface);
  z-index: 1;
}

.pulse {
  position: relative;
  width: 10px;
  height: 10px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--green);
  box-shadow: 0 0 0 0 color-mix(in srgb, var(--green) 60%, transparent);
  animation: ping 1.8s ease-out infinite;
}

@keyframes ping {
  to {
    box-shadow: 0 0 0 8px transparent;
  }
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

/* changes and walks: like a ride, with a bar beside it */
.bar-row {
  --bar: var(--line-dark);
  /* outline and buttons of a picked change: grey, else orange/red like its bar */
  --accent: var(--ink-mute);
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 12px 0 12px calc(var(--rail-x) + 28px);
}

.bar-row::before {
  content: '';
  position: absolute;
  left: calc(var(--rail-x) + 5px);
  top: 2px;
  bottom: -10px;
  width: 6px;
  border-radius: 3px;
  background: var(--bar);
}

/* up close to the stop of the ride above (not into the box of the ride you are on or picked, nor the status line) */
.ride:not(.current, .selected) + .bar-row:not(.current, .selected)::before {
  top: -10px;
}

/* another bar or the missing way on below: no stop to run on to */
.bar-row.open::before {
  bottom: 2px;
}

.bar-row + .bar-row::before {
  top: 0;
}

/* on foot: dotted */
.bar-row.dotted {
  --bar: var(--ink-mute);
}

.bar-row.dotted::before {
  border-radius: 0;
  background: radial-gradient(circle, var(--bar) 2.5px, transparent 3px) center top / 6px 10px repeat-y;
}

.bar-row.warning {
  --bar: var(--orange);
  --accent: var(--orange);
}

.bar-row.problem {
  --bar: var(--red);
  --accent: var(--red);
}

.bar-row p {
  margin: 0;
}

.bar-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 15px;
  font-weight: 500;
  color: var(--ink-soft);
}

.bar-title b {
  font-weight: 700;
  color: var(--ink);
}

.bar-row.warning .bar-title,
.bar-row.warning .bar-title b {
  color: var(--orange-dark);
}

.bar-row.problem .bar-title,
.bar-row.problem .bar-title b {
  color: var(--red-dark);
}

.bar-title svg,
.bar-walk svg {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.bar-walk {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-soft);
}

.bar-walk b {
  font-weight: 600;
  color: var(--ink);
}

/* a change still ahead can be picked, like a ride */
.bar-row.change:not(.past) {
  cursor: pointer;
}

button.bar-title {
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  text-align: left;
}

button.bar-title:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  border-radius: 6px;
}

/* changing right now: tinted like the ride you are on */
.bar-row.current {
  margin: 4px -10px;
  padding-right: 10px;
  padding-left: calc(var(--rail-x) + 38px);
  border-radius: var(--radius);
  background: var(--surface-soft);
}

.bar-row.current::before {
  left: calc(var(--rail-x) + 15px);
  top: 8px;
  bottom: 8px;
}

/* a picked change: boxed and outlined like a picked ride, with "Alternative finden" below */
.bar-row.selected {
  margin: 4px -10px;
  padding: 12px 10px 10px calc(var(--rail-x) + 38px);
  border-radius: var(--radius);
  box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--accent) 55%, transparent);
}

/* the bar ends with the text, above the button */
.bar-row.selected::before {
  left: calc(var(--rail-x) + 15px);
  top: 8px;
  bottom: calc(10px + 44px + 10px);
}

/* the button spans the box, like under a ride */
.bar-row .ride-actions {
  align-self: stretch;
  margin-left: calc(-1 * (var(--rail-x) + 28px));
}

/* the missing way on */
.step {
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

.step > svg {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

.step b {
  font-weight: 600;
  color: var(--ink);
}

.step-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-width: 0;
}

.step.problem {
  background: var(--red-soft);
  color: var(--red-dark);
}

.step.problem b {
  color: inherit;
}

.step.gap {
  border: 2px dashed color-mix(in srgb, var(--red) 50%, transparent);
}

.link {
  flex-shrink: 0;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  font-size: 13px;
  font-weight: 700;
  color: inherit;
  text-decoration: underline;
}

.goal {
  margin-top: 4px;
}

.goal-pin {
  display: grid;
  width: 20px;
  flex-shrink: 0;
  color: var(--red);
}

.goal-pin svg {
  width: 22px;
  height: 22px;
}

.goal.reached .goal-pin {
  color: var(--green-dark);
}

.end-btn {
  display: block;
  margin: 16px auto 0;
  padding: 10px 14px;
  border: 0;
  border-radius: 12px;
  background: none;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-soft);
}

.end-btn:hover {
  background: var(--surface);
}

/* ---- nothing picked yet ---- */
.intro {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 0 6px 12px;
  color: var(--ink-soft);
  font-weight: 500;
  line-height: 1.4;
}

.intro p {
  margin: 0;
}

.intro-icon {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  flex-shrink: 0;
  border-radius: 16px;
  background: var(--green-soft);
  color: var(--green-dark);
}

.intro-icon svg {
  width: 26px;
  height: 26px;
}

.section {
  margin: 14px 4px 8px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-mute);
}

.picks {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0 0 16px;
  padding: 0;
  list-style: none;
}

.pick {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  margin-bottom: 8px;
  padding: 12px 14px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--line);
  background: var(--surface);
  text-align: left;
}

.picks .pick {
  margin: 0;
}

.pick:hover {
  background: var(--surface-soft);
}

.pick-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-soft);
}

.pick-text > * {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pick-text b {
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
}

.pick-times {
  font-variant-numeric: tabular-nums;
}

.pick-day {
  margin-left: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-mute);
}

.pick-lines {
  display: flex;
  gap: 4px;
  margin-top: 4px;
}

.pick-action {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 700;
  color: var(--green-dark);
}

.pick-action svg {
  width: 16px;
  height: 16px;
}

.chev {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

.search-btn {
  width: 100%;
}

.search-btn svg {
  width: 20px;
  height: 20px;
}

@media (min-width: 768px) {
  .inner {
    padding-top: 24px;
  }
}
</style>
