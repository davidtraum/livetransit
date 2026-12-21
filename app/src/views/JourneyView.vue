<script setup lang="ts">
import { firstAlightIndex } from '@shared/checkin'
import { RAIL_MODE_GROUPS } from '@shared/modes'
import type { JourneyStop, JourneyTransitLeg, JourneyWalkLeg, TripDetails, TripStop } from '@shared/types'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AlightSheet from '@/components/AlightSheet.vue'
import AlternativesSheet from '@/components/AlternativesSheet.vue'
import JourneyStationSheet from '@/components/JourneyStationSheet.vue'
import Icon from '@/components/Icon.vue'
import LineBadge from '@/components/LineBadge.vue'
import NavSheet from '@/components/NavSheet.vue'
import { chatUnread } from '@/composables/useChat'
import { checkin, endCheckin, startCheckin as checkInTo } from '@/composables/useCheckin'
import {
  activeJourney,
  currentJourney,
  endJourney,
  issueText,
  journeyArrival,
  journeyDataAt,
  journeyNow,
  journeyPos,
  journeyProblems,
  journeyRealtime,
  journeyRestored,
  journeyTrips,
  journeyViewOpen,
  reloadJourney,
} from '@/composables/useJourney'
import { plannerTab } from '@/composables/usePlanner'
import { toast } from '@/composables/useToast'
import { following, tripProgress } from '@/composables/useTrip'
import { formatDistance, modeLabel } from '@/i18n'
import { fetchTrip } from '@/lib/api'
import { formatDuration, formatTime, formatTimeSeconds, serverNow } from '@/lib/clock'
import {
  alternativesAfter,
  changeTimes,
  findStop,
  isRide,
  journeyGuide,
  sameTrack,
  shiftedTail,
  suggestedAlights,
  unboardable,
  type JourneyIssue,
} from '@shared/journey'
import type { NavTarget } from '@/lib/navigation'
import { normalize } from '@shared/normalize'
import { shortStation } from '@shared/stationName'
import { splitLineName } from '@shared/lineName'
import { MODE_STYLE } from '@/lib/theme'

/**
 * The journey tab while you are on a journey: the journey, live – changes, where you are and what
 * goes wrong. With none, the tab is the planner (`PlannerView`), which shows the journey on top.
 */
const { t } = useI18n()
const router = useRouter()
const route = useRoute()

onMounted(() => (journeyViewOpen.value = true))
onBeforeUnmount(() => (journeyViewOpen.value = false))

const a = activeJourney
const j = currentJourney
const now = journeyNow

// no journey (any more, e.g. ended): the planner, to pick one; right after the start it may still be loading
watch(
  [a, journeyRestored],
  ([v, restored]) => restored && !v && void router.replace({ name: 'planner' }),
  { immediate: true },
)

const tail = computed(() => (j.value && a.value ? shiftedTail(j.value, a.value.tail) : null))
const ended = computed(() => journeyPos.value?.kind === 'end' && !a.value?.incomplete)
const realtime = journeyRealtime

/* ---- header: where to, when ---- */

/** at the goal; unknown while the way there is missing */
const arrival = journeyArrival

function delayClass(actual: number | null, scheduled: number | null): string {
  if (actual == null || scheduled == null || !realtime.value) return ''
  const min = Math.round((actual - scheduled) / 60)
  return min <= -1 ? 'early' : min >= 1 ? 'late' : 'ontime'
}

const remaining = computed(() => {
  const arr = arrival.value?.time
  return arr != null && arr > now.value ? formatDuration(arr - now.value) : null
})

/* ---- pull to refresh: pulled down at the top, the live data is loaded again ---- */

/** how far the pull must go (after the resistance) to refresh */
const PULL_TRIGGER = 64
/** soft resistance: approaches 96px however far you pull */
const rubber = (px: number) => (96 * px) / (px + 160)

const page = ref<HTMLElement | null>(null)
const pull = ref(0)
const pulling = ref(false)
const reloading = ref(false)
let pullStartY: number | null = null
let pullStartX = 0
/** how far a finger moves before it counts as a pull (a tap or a sideways swipe is none) */
const PULL_SLOP = 10

function onTouchStart(e: TouchEvent) {
  if (reloading.value || e.touches.length !== 1 || (page.value?.scrollTop ?? 0) > 0) return
  pullStartY = e.touches[0].clientY
  pullStartX = e.touches[0].clientX
}

function onTouchMove(e: TouchEvent) {
  if (pullStartY == null) return
  const dy = e.touches[0].clientY - pullStartY
  if (!pulling.value) {
    const dx = Math.abs(e.touches[0].clientX - pullStartX)
    // scrolling up or swiping sideways: no pull
    if (dy < 0 || dx > dy || (page.value?.scrollTop ?? 0) > 0) {
      if (dy < 0 || dx > PULL_SLOP) pullStartY = null
      return
    }
    if (dy < PULL_SLOP) return
    pulling.value = true
  }
  if (e.cancelable) e.preventDefault()
  pull.value = rubber(Math.max(0, dy - PULL_SLOP))
}

async function onTouchEnd() {
  if (pullStartY == null) return
  pullStartY = null
  if (!pulling.value) return
  pulling.value = false
  if (pull.value < PULL_TRIGGER) {
    pull.value = 0
    return
  }
  pull.value = PULL_TRIGGER
  reloading.value = true
  const ok = await reloadJourney()
  reloading.value = false
  pull.value = 0
  if (!ok) toast(t('current.refreshFailed'))
}

/* ---- status: one line, the worst first ---- */

const lineName = (line: string | null) => (line ? splitLineName(line).line : '')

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

/* ---- the course of the journey: a card per ride, what lies between as a line, a dot where you are ---- */

type Row =
  | { kind: 'walk'; key: string; leg: JourneyWalkLeg; place: string | null; to: boolean; past: boolean }
  /** before the first ride: waiting where it leaves */
  | { kind: 'wait'; key: string; leg: JourneyTransitLeg; past: false }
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
      /** "Gl. 10" → "Gl. 3", if known */
      from: string | null
      fromChanged: boolean
      to: string | null
      toChanged: boolean
      /** "Gleiches Gleis" instead of "Gl. 1 → Gl. 1" */
      same: string | null
      past: boolean
      issue: JourneyIssue | null
    }

const departed = (s: JourneyStop) => (s.time ?? s.scheduled ?? 0) <= now.value
const issueAt = (leg: number, kinds: JourneyIssue['kind'][]) => journeyProblems.value.find((i) => i.leg === leg && kinds.includes(i.kind)) ?? null

/** "Gl. 5" for trains, "Steig A" for buses and the like; null without a track */
const trackOf = (leg: JourneyTransitLeg, s: JourneyStop) =>
  s.track ? t(RAIL_MODE_GROUPS.has(leg.mode) ? 'common.track' : 'common.bay', { track: s.track }) : null

/** "Gleiches Gleis" or "Gleicher Steig" when the change from `a` to `b` stays at one track, else null */
const sameTrackText = (a: JourneyTransitLeg, b: JourneyTransitLeg) =>
  sameTrack(a, b) ? t(RAIL_MODE_GROUPS.has(b.mode) ? 'current.guide.sameTrack' : 'current.guide.sameBay') : null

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
      // no walk to the first stop (the guide on top tells when to set off): only waiting there, until it leaves
      if (pos.kind === 'before' && !unboardable(leg)) out.push({ kind: 'wait', key: `s${i}`, leg, past: false })
    } else {
      const c = changeTimes(jj, prev, i)
      const before = jj.legs[prev] as JourneyTransitLeg
      const distance = walks.length && walks.every((w) => w.leg.distance != null) ? walks.reduce((m, w) => m + w.leg.distance!, 0) : null
      out.push({
        kind: 'change',
        key: `c${i}`,
        index: i,
        seconds: c.available,
        walk: c.needed,
        distance,
        at: before.to.name,
        from: trackOf(before, before.to),
        fromChanged: before.to.trackChanged,
        to: trackOf(leg, leg.from),
        toChanged: leg.from.trackChanged,
        same: sameTrackText(before, leg),
        // still here while waiting for a ride that does not come
        past: behind(i) || (departed(leg.from) && !(pos.kind === 'change' && pos.leg === i)),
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

// the goal gets its own row when it is not already the last ride's stop, and once you are there
const showGoal = computed(() => !!gap.value || ended.value || rows.value[rows.value.length - 1]?.kind !== 'ride')

/**
 * The row with the circle beside it: where you are. On a ride its card, changing the change; before the start
 * waiting at the first stop; after the last ride on the way to the goal, then at the goal.
 */
const here = computed<string | null>(() => {
  const pos = journeyPos.value
  if (!pos) return null
  if (pos.kind === 'ride') return `r${pos.leg}`
  if (pos.kind === 'change') return `c${pos.leg}`
  const list = rows.value
  if (pos.kind === 'before') return list.find((r) => r.kind === 'wait')?.key ?? `r${pos.leg}`
  const walk = list.find((r) => r.kind === 'walk' && r.to && !r.past)
  return walk?.key ?? (gap.value ? 'gap' : 'goal')
})

/**
 * On opening, the course is scrolled to where you are, once: that row just below the card that stays on top.
 * Not when it is the first row anyway (the heading stays in view then).
 */
let scrolledToHere = false
watch(
  here,
  async (key) => {
    if (scrolledToHere || !key) return
    scrolledToHere = true
    await nextTick()
    const el = page.value
    const row = el?.querySelector<HTMLElement>('.course > .step.here')
    if (!el || !row || !row.previousElementSibling) return
    const info = el.querySelector<HTMLElement>('.info')
    const top = info ? (parseFloat(getComputedStyle(info).top) || 0) + info.offsetHeight + 12 : 12
    const delta = row.getBoundingClientRect().top - el.getBoundingClientRect().top - top
    if (delta > 0) el.scrollTop += delta
  },
  { immediate: true, flush: 'post' },
)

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

/** Where the way there leads: the spot of the stop from the vehicle's live data if loaded, else its name. */
const navTarget = ref<NavTarget | null>(null)
const navOpen = ref(false)

function openNav(leg: JourneyTransitLeg) {
  const trip = journeyTrips.value[leg.tripId]
  const stop = trip ? trip.stops[findStop(trip.stops, leg.from, 'dep')] : undefined
  navTarget.value = { name: leg.from.name, lat: stop?.lat, lon: stop?.lon }
  navOpen.value = true
}

/** "Gleis" or "Steig", and whether it is another one than planned */
function trackLabel(leg: JourneyTransitLeg): string {
  const rail = RAIL_MODE_GROUPS.has(leg.mode)
  const changed = leg.from.trackChanged
  return t(`current.guide.${rail ? 'track' : 'bay'}${changed ? 'Changed' : 'Label'}`)
}

/** Title, one sentence, the vehicle that matters next and whether to offer the check-in (and to ask about it). */
const guideView = computed(() => {
  const stop = blockedGuide.value
  if (!stop) return plainGuide.value
  if (!stop.hard) return stop
  // only hard to make: the connection may still be caught (it waits, you run), so checking in stays on offer
  const g = guide.value
  const plain = plainGuide.value
  const checkin = g?.kind === 'change' ? rideAt(g.ride) : (plain?.checkin ?? null)
  return { ...stop, checkin, ask: !!checkin && !checkedIn(checkin), line: checkin ? lineText(checkin) : '' }
})

/** "RE 5", or "Bus 460" for a bare number that says nothing on its own */
function lineText(leg: JourneyTransitLeg): string {
  const name = lineName(leg.line)
  return /^\d+$/.test(name) ? `${modeLabel(leg.mode)} ${name}` : name
}

/** The guide as it is when nothing stands in the way. */
const plainGuide = computed(() => {
  const g = guide.value
  if (!g) return null
  if (g.kind === 'walk') {
    return { title: t('current.guide.almost'), text: t('current.guide.walkLeft', { walk: walkText(tail.value!), place: shortStation(a.value?.toLabel ?? '') }), ride: null, change: null, checkin: null, ask: false }
  }
  const leg = rideAt(g.ride)
  const line = lineText(leg)
  if (g.kind === 'start') {
    const title =
      g.leaveIn >= 60
        ? t('current.guide.startsIn', { duration: formatDuration(g.leaveIn) })
        : g.departsIn >= 60
          ? t('current.guide.departsIn', { duration: formatDuration(g.departsIn) })
          : t('current.now.departsNow')
    const stop = shortStation(leg.from.name)
    const text = g.boarding
      ? t('current.guide.board', { stop })
      : g.setOff
        ? t('current.guide.setOff', { stop })
        : t('current.guide.from', { stop })
    return { title, text, ride: leg, change: null, checkin: g.boarding ? leg : null, ask: true, line }
  }
  if (g.kind === 'change') {
    const text = g.departsIn >= 60 ? t('current.guide.nextIn', { duration: formatDuration(g.departsIn) }) : t('current.now.departsNow')
    return { title: t('current.guide.change', { stop: shortStation(g.at) }), text, ride: leg, change: null, checkin: g.boarding ? leg : null, ask: true, line }
  }
  const next = g.next === null ? null : rideAt(g.next)
  // the change ahead, from which track to which and how long there is: whether checked in or not
  const change = next ? changeView(g.ride, g.next!) : null
  const text = next
    ? t('current.guide.changeIn', { duration: inTime(g.in), stop: shortStation(g.at) })
    : t('current.guide.arriveIn', { duration: inTime(g.in), stop: shortStation(g.at) })
  const after = !next && tail.value ? t('current.guide.thenWalk', { walk: walkText(tail.value), place: shortStation(a.value?.toLabel ?? '') }) : null
  return {
    title: g.checkedIn ? t('current.guide.checkedIn') : t('current.guide.sitIn', { line }),
    text: after ? `${text} ${after}` : text,
    ride: null,
    change,
    // checked in: the same button checks out again
    checkin: leg.cancelled && !g.checkedIn ? null : leg,
    ask: false,
    line,
  }
})

/**
 * The next step does not work (the ride falls out or does not stop where it should, the change cannot be made):
 * then the guide says so instead of the usual steps, and asks to look for another way.
 */
const blockedGuide = computed(() => {
  const g = guide.value
  if (!g || g.kind === 'walk') return null
  const problem = (leg: number | null, kinds: JourneyIssue['kind'][]) => (leg == null ? null : issueAt(leg, kinds))
  // a change counts when it cannot be made (no time left) or hardly (the way takes longer than the time left)
  const change = (leg: number | null) => {
    const i = problem(leg, ['missed', 'tight'])
    return i && (i.kind === 'missed' || hardToMake(i.leg)) ? i : null
  }
  // on board the change onto this ride is behind you
  const own = problem(g.ride, ['cancelled', 'skipped']) ?? (g.kind === 'onboard' ? null : change(g.ride))
  // before the ride (start, change) the change after it counts too: when it does not work, look for another way now
  const next = g.kind === 'onboard' ? (problem(g.next, ['cancelled', 'skipped']) ?? change(g.next)) : change(rideAfter(g.ride))
  const issue = own ?? next
  if (!issue) return null
  const at = g.kind === 'change' || (g.kind === 'onboard' && !own) ? shortStation(g.at) : null
  const place = issue.place ? shortStation(issue.place) : (at ?? '')
  const title =
    issue.kind === 'missed'
      ? t('current.guide.blocked.missed', { stop: place })
      : issue.kind === 'tight'
        ? t('current.guide.blocked.unlikely', { stop: place })
        : at
          ? t('current.guide.blocked.change', { stop: at })
          : t('current.guide.blocked.start')
  const text =
    issue.kind === 'missed' || issue.kind === 'tight' ? missedText(issue.leg) : t('current.guide.blocked.text', { issue: issueText(issue) })
  return { title, text, ride: null, change: null, checkin: null as JourneyTransitLeg | null, ask: false, line: '', hard: issue.kind === 'tight' }
})

/** The ride before leg `i`, or null when it is the first. */
function rideBefore(i: number): number | null {
  const legs = j.value?.legs ?? []
  for (let k = i - 1; k >= 0; k--) if (isRide(legs[k])) return k
  return null
}

/** The change to ride `next` is hard to make: the way there takes longer than the time left. */
function hardToMake(next: number): boolean {
  const prev = rideBefore(next)
  if (prev == null) return false
  const c = changeTimes(j.value!, prev, next)
  return c.needed > c.available
}

/** The next ride after leg `i`, or null when it is the last. */
function rideAfter(i: number): number | null {
  const legs = j.value?.legs ?? []
  for (let k = i + 1; k < legs.length; k++) if (isRide(legs[k])) return k
  return null
}

/** Why a change is too tight: how long there is from which track to which, and how long the way takes. */
function missedText(next: number): string {
  const jj = j.value!
  const prev = rideBefore(next)
  if (prev == null) return t('current.guide.blocked.missedText')
  const a = rideAt(prev)
  const b = rideAt(next)
  const c = changeTimes(jj, prev, next)
  const from = trackOf(a, a.to)
  const to = trackOf(b, b.from)
  const time =
    c.available <= 0
      ? t('current.guide.blocked.gone')
      : from && to && !sameTrack(a, b)
        ? t('current.guide.blocked.timeTracks', { duration: formatDuration(c.available), from, to })
        : t('current.guide.blocked.time', { duration: formatDuration(c.available) })
  const walk = c.available > 0 && c.needed > 0 ? ` ${t('current.guide.blocked.walk', { duration: formatDuration(c.needed) })}` : ''
  return `${time}${walk} ${t('current.guide.blocked.missedText')}`
}

/** The change after the ride you are on: from which track to which, and how long you have. */
function changeView(prev: number, next: number) {
  const a = rideAt(prev)
  const b = rideAt(next)
  const issue = issueAt(next, ['missed', 'tight'])
  const c = changeTimes(j.value!, prev, next)
  // the way between: the walks in the journey between the two rides, with their length when all of them know it
  const walks = j.value!.legs.slice(prev + 1, next).filter((l): l is JourneyWalkLeg => l.kind === 'walk')
  const distance = walks.length && walks.every((w) => w.distance != null) ? walks.reduce((m, w) => m + w.distance!, 0) : null
  return {
    from: trackOf(a, a.to),
    fromChanged: a.to.trackChanged,
    to: trackOf(b, b.from),
    toChanged: b.from.trackChanged,
    same: sameTrackText(a, b),
    time:
      issue?.kind === 'missed'
        ? t('current.guide.changeMissed')
        : t('current.guide.changeTime', { duration: formatDuration(Math.max(0, c.available)) }),
    walk: c.needed > 0 ? walkFor(c.needed, distance) : null,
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
  return { text: t('current.now.nextStop', { stop: shortStation(stop.name) }), time: stop.time ?? stop.scheduled }
}

const viaNames = computed(() => new Set((a.value?.via ?? []).map(normalize)))

/* ---- times and tracks ---- */

/** One time to read: the live one when it differs from the timetable (coloured), with the planned one small below. */
function times(s: JourneyStop) {
  const cls = delayClass(s.time, s.scheduled)
  const off = cls === 'late' || cls === 'early'
  return {
    main: formatTime(off ? s.time : (s.scheduled ?? s.time)),
    was: off ? formatTime(s.scheduled) : null,
    cls: s.cancelled ? 'strike' : off ? cls : '',
  }
}

const walkText = (w: JourneyWalkLeg) => walkFor(w.arr - w.dep, w.distance)

function walkFor(seconds: number, distance: number | null): string {
  const duration = formatDuration(seconds)
  return distance ? t('journey.walkDistance', { duration, distance: formatDistance(distance) }) : t('journey.walk', { duration })
}

/** Before the first ride: "Warten an Gleis 1", or at the stop when its track is not known. */
function waitText(leg: JourneyTransitLeg): string {
  const track = leg.from.track
  if (!track) return t('current.wait.stop', { stop: shortStation(leg.from.name) })
  return t(RAIL_MODE_GROUPS.has(leg.mode) ? 'current.wait.track' : 'current.wait.bay', { track })
}

type RideRow = Extract<Row, { kind: 'ride' }>
type ChangeRow = Extract<Row, { kind: 'change' }>

/** The head of a change: "Umstieg in Erfurt Hbf", or "Aufenthalt in Mainz" at a stop picked as a via. */
function changeTitle(r: ChangeRow): string {
  const place = shortStation(r.at)
  return viaNames.value.has(normalize(r.at)) ? t('journey.stayAt', { place }) : t('current.change.at', { place })
}

/** How it stands with a change, on a line below: "Knapp", "Nicht möglich"; nothing when it works out. */
function changeTag(r: ChangeRow): string | null {
  if (r.issue?.kind === 'missed') return t('current.change.missed')
  return r.issue?.kind === 'tight' ? t('current.change.tight') : null
}

/** The walk of a change after its icon: "5 min (350 m)", the distance when it is known. */
function changeWalk(r: ChangeRow): string {
  const duration = formatDuration(r.walk)
  return r.distance ? t('current.change.walkDistance', { duration, distance: formatDistance(r.distance) }) : duration
}

/** A station of the journey opens its sheet over the journey, on the info tab (facilities, elevators). */
function openStation(s: JourneyStop) {
  if (s.id) void router.push({ name: 'journeyStop', params: { id: s.id } })
}

const stationOpen = computed(() => route.name === 'journeyStop')
const closeStation = () => void router.push({ name: 'journey' })

const stationLink = (s: JourneyStop) => (s.id ? { type: 'button', title: t('journey.stationInfo', { station: shortStation(s.name) }) } : {})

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
 * follows: then the next ride's edit button offers them. Kept when the ride itself fails (falls out, does not stop):
 * then only planning from where you are helps.
 */
const statusAfter = computed(() => {
  const at = altAfter.value
  if (at == null) return null
  const next = rows.value[rows.value.findIndex((r) => r.kind === 'ride' && r.index === at) + 1]
  if (next?.kind !== 'change' || next.past) return at
  return journeyProblems.value.some((i) => i.leg === at && (i.kind === 'cancelled' || i.kind === 'skipped')) ? at : null
})

/**
 * The status line, when it shows. Before the journey starts an all-clear tells nothing the guide above does not:
 * only problems show then (the alternatives stay on the ride's edit button).
 */
const statusLine = computed(() => {
  if (statusAfter.value == null || blockedGuide.value) return null
  if (status.value?.cls === 'ok' && journeyPos.value?.kind === 'before') return null
  return status.value
})

/** the tint of the card on top: green while all goes to plan (live data) or you are there, red as soon as something does not */
const infoTone = computed(() => {
  if (blockedGuide.value || journeyProblems.value.length) return 'problem'
  if (ended.value || status.value?.cls === 'ok') return 'ok'
  return null
})

const altOpen = ref(false)
/** the ride whose edit button asked for the alternatives: from where it is boarded; null = from where you are */
const altAt = ref<number | null>(null)
let altOpener: HTMLElement | null = null

function openAlternatives(e: MouseEvent, at: number | null = null) {
  altOpener = e.currentTarget as HTMLElement
  altAt.value = at
  altOpen.value = true
}

/**
 * The edit button of a ride: other ways instead of it and what follows. On the ride you are on from its next stop
 * (none checked in to the last one), else from where it is boarded (after a change: where the ride before ends).
 */
const canEdit = (r: RideRow) => !r.past && (!r.current || altAfter.value != null)
const editRide = (r: RideRow, e: MouseEvent) => openAlternatives(e, r.current ? null : r.index)

/** the ride that comes next or that you are on: the first one not behind you */
const nextRide = computed(() => rows.value.find((r): r is RideRow => r.kind === 'ride' && !r.past)?.index ?? null)

/** Check-in and chat in the bar under the card: on the next ride only, and on one you are checked in to. */
const hasActions = (r: RideRow) => !r.past && (r.index === nextRide.value || checkedIn(r.leg))
/** The bar under the card (map, alternatives; check-in where it applies): on every ride not behind you. */
const hasBar = (r: RideRow) => !r.past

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

/* ---- another connection: the planner, in the same tab ---- */

/** to the planner's search, even if it was left on the saved connections */
function searchConnection() {
  plannerTab.value = 'search'
  void router.push({ name: 'planner' })
}
</script>

<template>
  <section
    ref="page"
    class="page"
    :aria-label="t('current.title')"
    :aria-busy="reloading"
    @touchstart="onTouchStart"
    @touchmove="onTouchMove"
    @touchend="onTouchEnd"
    @touchcancel="onTouchEnd"
  >
    <!-- covers the status bar, so the course does not scroll visibly beneath it (Android draws it see-through) -->
    <div class="safe-cover" aria-hidden="true" />
    <!-- pull to refresh: the circle that comes down with the pull and turns while it loads -->
    <div
      v-if="pull > 0 || reloading"
      class="pull"
      :class="{ ready: pull >= PULL_TRIGGER, loading: reloading, dragging: pulling }"
      :style="{ transform: `translate(-50%, ${pull - 44}px)` }"
      aria-hidden="true"
    >
      <Icon v-if="reloading" name="spinner" />
      <Icon v-else name="refresh" :style="{ transform: `rotate(${pull * 4}deg)` }" />
    </div>
    <span v-if="reloading" class="sr-only" role="status">{{ t('current.refreshing') }}</span>
    <div class="inner" :class="{ dragging: pulling }" :style="pull > 0 ? { transform: `translateY(${pull}px)` } : undefined">
      <template v-if="a && j">
        <header class="head">
          <div class="head-text">
            <h1>{{ t('current.heading', { place: shortStation(a.toLabel) }) }}</h1>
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
          <div class="head-actions">
            <!-- another connection (the way back, say): the planner, in this tab -->
            <button
              class="head-btn"
              type="button"
              :title="t('current.searchOther')"
              :aria-label="t('current.searchOther')"
              @click="searchConnection"
            >
              <Icon name="search" />
            </button>
            <!-- the whole journey with its stations and changes on the map -->
            <button
              class="head-btn"
              type="button"
              :title="t('journeyMap.openTitle')"
              :aria-label="t('journeyMap.openTitle')"
              @click="router.push({ name: 'journeyMap' })"
            >
              <Icon name="map" />
            </button>
          </div>
        </header>

        <button v-if="otherCheckin" class="checked-other" type="button" @click="showOnMap(otherCheckin.tripId)">
          <LineBadge :mode="otherCheckin.mode" :line="otherCheckin.line" size="sm" />
          <span class="checked-other-text">{{ t('current.checkedIn', { stop: shortStation(otherCheckin.alightName) }) }}</span>
          <Icon name="chevron" class="chev" />
        </button>

        <!-- what is going on now: what to do, how the rest is going and the way to other connections -->
        <div v-if="guideView || ended || statusLine" class="info" :class="infoTone">
          <div v-if="guideView" class="guide">
            <p v-if="blockedGuide" class="guide-title blocked"><Icon name="alert" />{{ guideView.title }}</p>
            <p v-else class="guide-title">{{ guideView.title }}</p>
            <p class="guide-text">{{ guideView.text }}</p>
            <button
              v-if="blockedGuide"
              class="btn guide-search"
              type="button"
              aria-haspopup="dialog"
              @click="openAlternatives($event)"
            >
              <Icon name="search" />
              {{ t('current.guide.blocked.search') }}
            </button>
            <p v-if="guideView.change && (guideView.change.same || guideView.change.from || guideView.change.to)" class="guide-ride guide-change">
              <span v-if="guideView.change.same" class="track" :class="{ changed: guideView.change.fromChanged || guideView.change.toChanged }">
                {{ guideView.change.same }}
              </span>
              <template v-else-if="guideView.change.from || guideView.change.to">
                <span class="track" :class="{ changed: guideView.change.fromChanged }">{{ guideView.change.from ?? '?' }}</span>
                <span class="guide-arrow" aria-hidden="true">→</span>
                <span class="track" :class="{ changed: guideView.change.toChanged }">{{ guideView.change.to ?? '?' }}</span>
              </template>
            </p>
            <!-- how long there is for the change, and how far the way is -->
            <p v-if="guideView.change" class="guide-change-meta">
              <b class="guide-time" :class="{ late: guideView.change.issue }">{{ guideView.change.time }}</b>
              <span v-if="guideView.change.walk" class="change-part"><Icon name="walk" />{{ guideView.change.walk }}</span>
            </p>
            <!-- the next departure: the vehicle, when and from which track, and the way there -->
            <template v-if="guideView.ride">
              <p class="guide-ride">
                <LineBadge :mode="guideView.ride.mode" :line="guideView.ride.line" size="sm" />
                <span class="dep-headsign">{{ guideView.ride.headsign ? `→ ${shortStation(guideView.ride.headsign)}` : modeLabel(guideView.ride.mode) }}</span>
              </p>
              <div class="dep">
                <p class="dep-fact">
                  <span class="dep-label">
                    {{ t('current.guide.departure') }}
                    <s v-if="delayClass(guideView.ride.from.time, guideView.ride.from.scheduled) === 'late'" class="was">{{ formatTime(guideView.ride.from.scheduled) }}</s>
                  </span>
                  <b class="dep-value" :class="delayClass(guideView.ride.from.time, guideView.ride.from.scheduled)">{{ formatTime(guideView.ride.from.time ?? guideView.ride.from.scheduled) }}</b>
                </p>
                <p v-if="guideView.ride.from.track" class="dep-fact" :class="{ changed: guideView.ride.from.trackChanged }">
                  <span class="dep-label">{{ trackLabel(guideView.ride) }}</span>
                  <b class="dep-value">{{ guideView.ride.from.track }}</b>
                </p>
                <button
                  class="dep-nav"
                  type="button"
                  aria-haspopup="dialog"
                  :title="t('current.guide.navigateTitle', { stop: guideView.ride.from.name })"
                  :aria-label="t('current.guide.navigateTitle', { stop: guideView.ride.from.name })"
                  @click="openNav(guideView.ride)"
                >
                  <Icon name="navigate" />
                </button>
              </div>
            </template>
            <div v-if="guideView.checkin" class="guide-action">
              <span v-if="guideView.ask" class="guide-ask">{{ t('current.guide.sitIn', { line: guideView.line }) }}</span>
              <button
                class="btn guide-checkin"
                :class="{ 'btn-primary': !checkedIn(guideView.checkin) }"
                type="button"
                :disabled="loadingTrip === guideView.checkin.tripId"
                @click="onCheckin(guideView.checkin, $event)"
              >
                <Icon :name="loadingTrip === guideView.checkin.tripId ? 'spinner' : 'checkin'" />
                {{ checkedIn(guideView.checkin) ? t('trip.checkOut') : t('trip.checkIn') }}
              </button>
            </div>
          </div>
          <div v-else-if="ended" class="guide">
            <p class="guide-title arrived"><Icon name="check" />{{ t('current.arrived') }}</p>
            <div class="guide-action">
              <button class="btn btn-primary guide-checkin" type="button" @click="end">
                <Icon name="check" />
                {{ t('current.done') }}
              </button>
            </div>
          </div>

          <button v-if="statusLine" class="status" :class="statusLine.cls" type="button" aria-haspopup="dialog" @click="openAlternatives($event)">
            <Icon :name="statusLine.icon" class="status-icon" />
            <span class="status-text">{{ statusLine.text }}</span>
            <span v-if="statusLine.more" class="more">{{ t('current.more', { n: statusLine.more }) }}</span>
            <span class="status-action">
              {{ t('current.alternatives') }}
              <Icon name="chevron" />
            </span>
          </button>
        </div>

        <!-- the course: a card per ride, what lies between as a line, and on the left a blinking dot where you are -->
        <ol class="course">
          <li
            v-for="r in rows"
            :key="r.key"
            class="step"
            :class="[r.kind, r.kind === 'change' ? r.issue?.severity : null, { past: r.past, here: here === r.key }]"
          >
            <template v-if="here === r.key">
              <span class="mark" aria-hidden="true" />
              <span class="sr-only">{{ t('current.here') }}</span>
            </template>

            <p v-if="r.kind === 'walk'" class="line">
              <Icon name="walk" />
              <span class="line-text">
                <b>{{ walkText(r.leg) }}</b>
                <template v-if="r.place"> · {{ t(r.to ? 'journey.walkTo' : 'journey.walkFrom', { place: shortStation(r.place) }) }}</template>
              </span>
            </p>

            <p v-else-if="r.kind === 'wait'" class="line">
              <span class="line-text">
                <b :class="{ changed: r.leg.from.trackChanged }">{{ waitText(r.leg) }}</b>
                <template v-if="r.leg.from.track"> · {{ shortStation(r.leg.from.name) }}</template>
              </span>
              <!-- how long still, once you are there (on the way there, the guide on top tells when to set off) -->
              <b v-if="here === r.key" class="line-end">{{ inTime((r.leg.from.time ?? r.leg.from.scheduled ?? now) - now) }}</b>
            </p>

            <!-- a change: where, then the time there and the walk, below how it stands; on the right from which track to which;
                 when it does not work out, the line leads to other ways from there -->
            <component
              :is="r.issue ? 'button' : 'p'"
              v-else-if="r.kind === 'change'"
              class="line change"
              v-bind="r.issue ? { type: 'button', 'aria-haspopup': 'dialog', title: t('current.alternatives') } : {}"
              @click="r.issue && openAlternatives($event, r.index)"
            >
              <span class="line-text">
                <b class="change-at">{{ changeTitle(r) }}</b>
                <span class="change-meta">
                  <span class="change-part"><Icon name="clock" />{{ formatDuration(r.seconds) }}</span>,
                  <span class="change-part"><Icon name="walk" />{{ changeWalk(r) }}<span class="sr-only"> {{ t('journey.walkOnly') }}</span></span>
                </span>
                <!-- how it stands, only when it is tight or cannot be made: a line of its own below -->
                <span v-if="changeTag(r)" class="change-state"><Icon name="alert" />{{ changeTag(r) }}</span>
              </span>
              <span v-if="r.same" class="line-end tracks">
                <span class="track" :class="{ changed: r.fromChanged || r.toChanged }">{{ r.same }}</span>
              </span>
              <span v-else-if="r.from || r.to" class="line-end tracks">
                <span class="track" :class="{ changed: r.fromChanged }">{{ r.from ?? '?' }}</span>
                <span aria-hidden="true">→</span>
                <span class="track" :class="{ changed: r.toChanged }">{{ r.to ?? '?' }}</span>
              </span>
              <Icon v-if="r.issue" name="chevron" class="chev" />
            </component>

            <article
              v-else
              class="card"
              :class="{ current: r.current, cancelled: r.leg.cancelled, 'has-actions': hasBar(r) }"
              :style="{ '--accent': MODE_STYLE[r.leg.mode].color }"
            >
              <div class="card-head">
                <div class="ride-head">
                  <LineBadge :mode="r.leg.mode" :line="r.leg.line" size="sm" />
                  <span class="headsign">{{ r.leg.headsign ? `→ ${shortStation(r.leg.headsign)}` : modeLabel(r.leg.mode) }}</span>
                </div>
              </div>

              <div class="route">
                <div class="stop-row">
                  <span v-for="tm in [times(r.leg.from)]" :key="0" class="t">
                    <span :class="tm.cls">{{ tm.main }}</span>
                    <s v-if="tm.was" class="t-was">{{ tm.was }}</s>
                  </span>
                  <span class="node" />
                  <component
                    :is="r.leg.from.id ? 'button' : 'span'"
                    class="stop-name"
                    v-bind="stationLink(r.leg.from)"
                    @click="openStation(r.leg.from)"
                  >
                    {{ shortStation(r.leg.from.name) }}
                  </component>
                  <span v-if="r.leg.from.track" class="track" :class="{ changed: r.leg.from.trackChanged }">
                    {{ trackOf(r.leg, r.leg.from) }}
                  </span>
                </div>

                <div class="ride-body">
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
                      <component :is="m.id ? 'button' : 'span'" class="mid-name" v-bind="stationLink(m)" @click="openStation(m)">
                        {{ shortStation(m.name) }}
                      </component>
                    </li>
                  </ul>
                </div>

                <div class="stop-row">
                  <span v-for="tm in [times(r.leg.to)]" :key="0" class="t">
                    <span :class="tm.cls">{{ tm.main }}</span>
                    <s v-if="tm.was" class="t-was">{{ tm.was }}</s>
                  </span>
                  <span class="node" />
                  <component
                    :is="r.leg.to.id ? 'button' : 'span'"
                    class="stop-name"
                    v-bind="stationLink(r.leg.to)"
                    @click="openStation(r.leg.to)"
                  >
                    {{ shortStation(r.leg.to.name) }}
                  </component>
                  <span v-if="r.leg.to.track" class="track" :class="{ changed: r.leg.to.trackChanged }">
                    {{ trackOf(r.leg, r.leg.to) }}
                  </span>
                </div>
              </div>

              <!-- what to do on a ride still ahead: one bar along the bottom of its card;
                   checking in only on the next ride (or the one you are checked in to), also before
                   it is on its way: on the platform the check-in waits for the vehicle -->
              <div v-if="hasBar(r)" class="ride-actions">
                <button
                  v-if="hasActions(r)"
                  class="act checkin"
                  :class="{ on: checkedIn(r.leg) }"
                  type="button"
                  :disabled="loadingTrip === r.leg.tripId || (!checkedIn(r.leg) && r.leg.cancelled)"
                  @click="onCheckin(r.leg, $event)"
                >
                  <Icon :name="loadingTrip === r.leg.tripId ? 'spinner' : 'checkin'" />
                  <span class="act-label">{{ checkedIn(r.leg) ? t('trip.checkOut') : t('trip.checkIn') }}</span>
                </button>
                <button class="act map" type="button" :disabled="!isLive(r.leg)" @click="showOnMap(r.leg.tripId)">
                  <Icon name="follow" />
                  <span class="act-label">{{ t('nav.map') }}</span>
                </button>
                <!-- the chat is for the people on board: only once you are checked in -->
                <button v-if="checkedIn(r.leg)" class="act chat" type="button" :title="t('chat.openTitle')" @click="router.push({ name: 'chat' })">
                  <Icon name="chat" />
                  <span class="act-label">{{ t('chat.open') }}</span>
                  <span v-if="chatUnread" class="unread">{{ chatUnread > 9 ? '9+' : chatUnread }}</span>
                </button>
                <!-- other ways instead of this ride: the alternatives, just an icon at the far end -->
                <button
                  v-if="canEdit(r)"
                  class="act act-icon"
                  type="button"
                  aria-haspopup="dialog"
                  :title="t('current.editRide', { line: lineName(r.leg.line) || modeLabel(r.leg.mode) })"
                  :aria-label="t('current.editRide', { line: lineName(r.leg.line) || modeLabel(r.leg.mode) })"
                  @click="editRide(r, $event)"
                >
                  <Icon name="edit" />
                </button>
              </div>
            </article>
          </li>

          <li v-if="gap" class="step gap" :class="{ here: here === 'gap' }">
            <template v-if="here === 'gap'">
              <span class="mark" aria-hidden="true" />
              <span class="sr-only">{{ t('current.here') }}</span>
            </template>
            <div class="gap-box">
              <Icon name="alert" />
              <b class="gap-text">{{ issueText(gap) }}</b>
              <button class="link" type="button" aria-haspopup="dialog" @click="openAlternatives($event)">{{ t('current.alternatives') }}</button>
            </div>
          </li>

          <li v-if="showGoal" class="step goal" :class="{ here: here === 'goal' }">
            <template v-if="here === 'goal'">
              <span class="mark" aria-hidden="true" />
              <span class="sr-only">{{ t('current.here') }}</span>
            </template>
            <p class="line">
              <Icon name="pin" class="goal-pin" />
              <span class="line-text goal-name">{{ shortStation(a.toLabel) }}</span>
              <span v-if="arrival" class="line-end goal-time">
                <s v-if="delayClass(arrival.time, arrival.scheduled) && delayClass(arrival.time, arrival.scheduled) !== 'ontime'" class="was">{{ formatTime(arrival.scheduled) }}</s>
                <b :class="delayClass(arrival.time, arrival.scheduled)">{{ formatTime(arrival.time ?? arrival.scheduled) }}</b>
              </span>
            </p>
          </li>
        </ol>

        <button class="end-btn" type="button" @click="end">{{ t('current.end') }}</button>
        <p v-if="journeyDataAt" class="data-at">{{ t('current.dataAt', { time: formatTimeSeconds(journeyDataAt) }) }}</p>

        <AlternativesSheet :open="altOpen" :at="altAt" @close="closeAlternatives" @live="showOnMap" />
        <JourneyStationSheet :open="stationOpen" @close="closeStation" />
        <NavSheet :open="navOpen" :target="navTarget" @close="navOpen = false" />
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
  transition: transform 0.25s ease;
  max-width: 720px;
  margin: 0 auto;
  padding: calc(var(--safe-top) + 12px) calc(var(--safe-right) + 12px) 24px calc(var(--safe-left) + 12px);
}

.safe-cover {
  position: sticky;
  top: 0;
  z-index: 3;
  height: var(--safe-top);
  margin-bottom: calc(-1 * var(--safe-top));
  background: var(--surface-soft);
  pointer-events: none;
}

/* ---- pull to refresh ---- */
.inner.dragging {
  transition: none;
}

.pull {
  position: absolute;
  top: calc(var(--safe-top) + 8px);
  left: 50%;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: var(--surface);
  color: var(--ink-soft);
  box-shadow: 0 2px 8px rgb(0 0 0 / 0.12);
  transition: transform 0.25s ease;
}

.pull.dragging {
  transition: none;
}

.pull.ready,
.pull.loading {
  color: var(--ink);
}

.pull svg {
  width: 20px;
  height: 20px;
}

@media (prefers-reduced-motion: reduce) {
  .inner,
  .pull {
    transition: none;
  }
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

.head-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.head-btn {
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

.head-btn:hover {
  background: var(--surface-soft);
}

.head-btn svg {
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

/* ---- on top: what is going on now ---- */
.info {
  /* stays at the top while the course scrolls below it */
  position: sticky;
  top: calc(var(--safe-top) + 8px);
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px 16px;
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--surface);
  box-shadow: 0 6px 16px -10px rgb(0 0 0 / 0.25);
}

/* all goes to plan: green; something does not: red */
.info.ok {
  border-color: color-mix(in srgb, var(--green) 35%, transparent);
  background: var(--green-soft);
}

.info.problem {
  border-color: color-mix(in srgb, var(--red) 35%, transparent);
  background: var(--red-soft);
}

/* on a tinted card the status line stands out as a light strip */
.info.ok .status,
.info.problem .status {
  background: var(--surface);
}

/* covers the strip above the stuck card, so the course does not show through there */
.info::before {
  content: '';
  position: absolute;
  left: -13px;
  right: -13px;
  /* measured from inside the border: start above it, so the strip does not cover the top border */
  bottom: calc(100% + 1px);
  height: 8px;
  background: var(--surface-soft);
  pointer-events: none;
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

/* ---- the course: a card per ride, lines between, on the left a blinking dot where you are ---- */
.course {
  /* room on the left for the dot (and a little air), also where it is not, so nothing moves when it moves on */
  --mark: 16px;
  --gutter: calc(var(--mark) + 6px);
  list-style: none;
  margin: 14px 0 0;
  padding: 0;
}

.step {
  display: grid;
  grid-template-columns: var(--gutter) minmax(0, 1fr);
  align-items: start;
  padding-bottom: 10px;
}

.step:last-child {
  padding-bottom: 0;
}

.step > :not(.mark) {
  grid-column: 2;
}

.step.past {
  opacity: 0.5;
}

/* where you are: a ring with a dot, blinking, halfway down the step it stands before */
.mark {
  grid-column: 1;
  grid-row: 1;
  align-self: center;
  justify-self: start;
  box-sizing: border-box;
  width: var(--mark);
  height: var(--mark);
  border: 2px solid var(--green);
  border-radius: 50%;
  background: radial-gradient(circle, var(--green) 0 3px, var(--surface) 3.5px);
  box-shadow: 0 0 0 0 color-mix(in srgb, var(--green) 50%, transparent);
  animation: ping 1.8s ease-out infinite;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* between the cards: walks, waiting, changes – a line of text */
.line {
  display: flex;
  align-items: center;
  gap: 4px 8px;
  min-height: 24px;
  margin: 0;
  padding: 0 4px;
  font-size: 15px;
  font-weight: 500;
  color: var(--ink-soft);
}

.line > svg {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.line-text {
  flex: 1 1 0;
  min-width: 0;
}

.line-text > svg {
  display: inline-block;
  width: 16px;
  height: 16px;
  margin-right: 4px;
  vertical-align: -3px;
}

/* a change that does not work out: the whole line leads to the alternatives */
button.change {
  width: 100%;
  padding-block: 4px;
  border: 0;
  border-radius: 10px;
  background: none;
  font: inherit;
  font-size: 15px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}

button.change:hover {
  background: color-mix(in srgb, currentColor 8%, transparent);
}

button.change:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 1px;
}

.change .chev {
  color: inherit;
}

/* a change in lines: where, then the time there and the walk, each after its icon; below, if at all, how it stands */
.change-at {
  display: block;
}

.change-state > svg {
  display: inline-block;
  width: 15px;
  height: 15px;
  margin-right: 3px;
  vertical-align: -2px;
}

.change-meta {
  display: block;
  font-size: 14px;
}

.change-state {
  display: block;
  font-size: 14px;
  font-weight: 700;
}

.change-part {
  white-space: nowrap;
}

.change-part > svg {
  display: inline-block;
  width: 15px;
  height: 15px;
  margin-right: 3px;
  vertical-align: -2px;
}

.line b {
  font-weight: 700;
  color: var(--ink);
}

.line b.changed {
  color: var(--red-dark);
}

/* the time to wait, the tracks of a change: on the right */
.line-end {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}

.step.warning .line,
.step.warning .line b {
  color: var(--orange-dark);
}

.step.problem .line,
.step.problem .line b {
  color: var(--red-dark);
}

.goal-name {
  overflow-wrap: anywhere;
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
}

.goal-time {
  font-size: 16px;
}

.line > svg.goal-pin {
  width: 20px;
  height: 20px;
  color: var(--red);
}

/* ---- a ride: its card ---- */
.card {
  position: relative;
  padding: 6px 10px 10px 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--surface);
}

/* the ride you are on stands out, tinted in its colour */
.card.current {
  border-color: color-mix(in srgb, var(--accent) 35%, transparent);
  background: color-mix(in srgb, var(--accent) 10%, var(--surface));
}

/* the bar of buttons closes the card at the bottom */
.card.has-actions {
  padding-bottom: 0;
  overflow: hidden;
}

.card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
}

.ride-head {
  display: flex;
  flex: 1;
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
  font-weight: 700;
  font-size: 16px;
}

/* from where it is boarded to where it is left, with the line between */
.route {
  --time-w: 50px;
  --rail-x: calc(var(--time-w) + 12px);
  position: relative;
}

.route::before {
  content: '';
  position: absolute;
  left: calc(var(--rail-x) + 5px);
  top: 20px;
  bottom: 20px;
  width: 6px;
  border-radius: 3px;
  background: var(--accent);
}

.card.cancelled .route::before {
  background: repeating-linear-gradient(var(--accent) 0 6px, transparent 6px 12px);
}

.stop-row {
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

/* the planned time under a live one that differs: small, struck through */
.t .t-was {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-mute);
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
  display: -webkit-box;
  flex: 1;
  min-width: 0;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
  font-weight: 600;
  font-size: 15px;
  line-height: 1.25;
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

.card .track {
  background: color-mix(in srgb, var(--ink) 6%, transparent);
}

.track.changed {
  background: var(--red-soft);
  color: var(--red-dark);
}

.line .track {
  background: var(--surface);
  box-shadow: inset 0 0 0 1px var(--line);
}

.line .track.changed {
  background: var(--red-soft);
  box-shadow: none;
}

.ride-body {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-height: 12px;
  padding: 4px 0 6px calc(var(--rail-x) + 28px);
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

/* the dot on the line of the ride you are on: where the vehicle is between its stops */
.now-line .pulse {
  position: absolute;
  left: calc(var(--rail-x) + 1px);
  width: 14px;
  height: 14px;
  border: 3px solid var(--surface);
  animation: none;
  z-index: 1;
}

/* ---- what to do now ---- */
.guide {
  display: flex;
  flex-direction: column;
  gap: 6px;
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

.guide-title.blocked {
  color: var(--red-dark);
}

.guide-title.blocked svg {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

/* in the course: no way on from the last ride (the icon beside the text, the way to alternatives under it) */
.gap-box {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr);
  align-items: start;
  gap: 4px 8px;
  color: var(--red-dark);
}

.gap-box svg {
  width: 20px;
  height: 20px;
  margin-top: 1px;
}

.gap-box .link {
  grid-column: 2;
  justify-self: start;
}

/* the step does not work: the way to another one, as big as it gets */
.guide-search {
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 46px;
  margin-top: 6px;
  border-color: var(--red);
  background: var(--red);
  color: #fff;
  font-size: 15px;
  font-weight: 700;
}

.guide-search svg {
  width: 18px;
  height: 18px;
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
  font-size: 14px;
  font-weight: 600;
}

.guide-arrow {
  flex-shrink: 0;
  color: var(--ink-mute);
}

.guide-change {
  flex-wrap: wrap;
  row-gap: 4px;
}

.guide-change-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-soft);
}

.guide-change-meta .guide-time:not(.late) {
  color: var(--ink);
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

.dep-headsign {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

/* when and from which track, as big as the title, with the way there beside it;
   full width of the card, like the status line below it */
.dep {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}

.dep-fact {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  padding: 8px 12px;
  border-radius: var(--radius);
  background: var(--surface-soft);
}

.dep-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-mute);
}

.dep-value {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.dep-fact.changed {
  background: var(--red-soft);
}

.dep-fact.changed .dep-label,
.dep-fact.changed .dep-value {
  color: var(--red-dark);
}

.dep-nav {
  display: flex;
  flex: none;
  border: 0;
  font: inherit;
  cursor: pointer;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 56px;
  padding: 8px 10px;
  border-radius: var(--radius);
  background: var(--blue-soft);
  color: var(--blue-dark);
  text-decoration: none;
}

.dep-nav:active {
  filter: brightness(0.95);
}

.dep-nav:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: 2px;
}

.dep-nav svg {
  width: 24px;
  height: 24px;
}

.guide-action {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-top: 4px;
}

.guide-ask {
  font-size: 15px;
  font-weight: 700;
  color: var(--blue-dark);
}

.guide-checkin {
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 46px;
  padding: 0 14px;
  font-size: 15px;
  font-weight: 700;
}

.guide-checkin svg {
  width: 18px;
  height: 18px;
}

/* one bar along the bottom of the card, edge to edge, the buttons divided by thin lines */
.ride-actions {
  --divider: color-mix(in srgb, var(--accent) 22%, var(--line));
  display: flex;
  margin: 10px -10px 0 -12px;
  border-top: 1px solid var(--divider);
  background: color-mix(in srgb, var(--surface) 55%, transparent);
}

/* as wide as its label, the rest of the bar shared out evenly */
.act {
  position: relative;
  display: inline-flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 0;
  min-height: 48px;
  padding: 0 8px;
  border: 0;
  border-radius: 0;
  background: none;
  color: var(--ink);
  font-weight: 600;
  font-size: 14px;
  white-space: nowrap;
}

.act + .act {
  border-left: 1px solid var(--divider);
}

.act:not(:disabled):hover {
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}

.act:not(:disabled):active {
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.act:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -3px;
}

.act svg {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}

/* on a very narrow screen a long label is cut short rather than run into the next button */
.act-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* the main action, green like the check-in on the vehicle; tinted while checked in (then it checks out) */
.act.checkin {
  color: var(--green-dark);
  font-weight: 700;
}

.act.checkin.on {
  background: var(--green-soft);
}

.act:disabled {
  color: var(--ink-mute);
  font-weight: 600;
}

/* the icon-only button at the far end: only as wide as it needs, its icon muted like in the card head */
.act.act-icon {
  flex: 0 0 auto;
  width: 52px;
  padding: 0;
  color: var(--ink-mute);
}

.act .unread {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--red);
  color: #fff;
  font-size: 11px;
  line-height: 18px;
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
  text-align: left;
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

button.stop-name,
button.mid-name {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

button.stop-name:hover,
button.mid-name:hover,
button.stop-name:focus-visible,
button.mid-name:focus-visible {
  text-decoration: underline;
  text-underline-offset: 3px;
  outline: none;
}

.mid-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 500;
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

.data-at {
  margin: 2px 0 0;
  text-align: center;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-mute);
}

.chev {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

/* a very narrow screen: in the bar the icons go above their labels, so the labels still fit */
@media (max-width: 360px) {
  .act:not(.act-icon) {
    flex-direction: column;
    gap: 2px;
    min-height: 54px;
    padding: 6px 4px;
    font-size: 12px;
  }
}

@media (min-width: 768px) {
  .inner {
    padding-top: 24px;
  }
}
</style>
