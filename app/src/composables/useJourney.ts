import { cleanJourney, savedKey } from '@shared/saved'
import type { Journey, JourneyTransitLeg, JourneyWalkLeg, TripDetails } from '@shared/types'
import { computed, ref, shallowRef, watch } from 'vue'
import { t } from '@/i18n'
import { fetchPlan, fetchTrip } from '@/lib/api'
import { serverNow } from '@/lib/clock'
import {
  activeJourneyOf,
  bestConnection,
  continueWith,
  findStop,
  isRide,
  journeyCurrent,
  journeyExpiresAt,
  journeyIssues,
  journeyOf,
  journeyPosition,
  journeyWithRide,
  liveJourney,
  nextStopIndex,
  plannedRide,
  rideOnTrip,
  sameStop,
  type ActiveJourney,
  type JourneyGoal,
  type JourneyIssue,
  type ReplanPoint,
  type TripsById,
} from '@/lib/journey'
import { loadJson, saveJson } from '@/lib/storage'
import { splitLineName } from '@/lib/theme'
import { checkin, type ActiveCheckin } from './useCheckin'
import { toast } from './useToast'

/*
 * The journey you are on (the journey tab, with the planner): picked from the planner, a saved
 * connection or a check-in (checking in with no journey on makes that ride
 * the journey), kept on the device. While there is one, the live
 * data of its vehicles is loaded now and then, so delays, changed tracks and
 * missed connections show up. Checking in to a vehicle the journey does not
 * plan changes it: that ride, then the best way on to the goal.
 */

export type { ActiveJourney }

const STORAGE_KEY = 'livetransit.journey'
const TICK_MS = 10_000
/** live data of the vehicles: this often while the tab is open, else less often */
const REFRESH_OPEN_SECONDS = 30
const REFRESH_SECONDS = 90
/** a ride's live data is still loaded this long after it arrived */
const AFTER_RIDE_SECONDS = 10 * 60

export const activeJourney = shallowRef<ActiveJourney | null>(null)
/** live data of the journey's vehicles, by trip id */
export const journeyTrips = shallowRef<TripsById>({})
/** server time, ticks while there is a journey */
export const journeyNow = ref(serverNow())
/** the journey is open (its page or its map): its data is loaded more often */
export const journeyViewOpen = ref(false)
/** what was stored on the device has been read: no journey from then on means there is none */
export const journeyRestored = ref(false)
/** when the live data of the journey was last loaded (server seconds); null until it was */
export const journeyUpdatedAt = ref<number | null>(null)

/** The journey with the live data of its vehicles. */
export const currentJourney = computed(() => (activeJourney.value ? liveJourney(activeJourney.value.journey, journeyTrips.value) : null))

export const journeyPos = computed(() =>
  currentJourney.value ? journeyPosition(currentJourney.value, journeyNow.value, checkin.value?.tripId ?? null) : null,
)

export const journeyProblems = computed(() =>
  currentJourney.value && activeJourney.value
    ? journeyIssues(currentJourney.value, journeyNow.value, activeJourney.value.incomplete, checkin.value?.tripId ?? null)
    : [],
)

/** Something on the rest of the journey does not work as planned. */
export const journeyBroken = computed(() => journeyProblems.value.some((i) => i.severity === 'problem'))

/** Some ride of the journey has live data (else it goes by the timetable only). */
export const journeyRealtime = computed(() => !!currentJourney.value?.legs.some((l) => isRide(l) && l.realtime))

/** At the goal, with the walk to it: live and as planned. Unknown while the way there is missing. */
export const journeyArrival = computed(() => {
  const j = currentJourney.value
  const a = activeJourney.value
  if (!j || !a || a.incomplete) return null
  const walk = a.tail ? a.tail.arr - a.tail.dep : 0
  return { time: j.arr + walk, scheduled: j.scheduledArr + walk }
})

/** A problem on the journey in words. */
export function issueText(i: JourneyIssue): string {
  const line = i.line ? splitLineName(i.line).line : ''
  return t(`current.issue.${i.kind}`, { line, place: i.place ?? '', track: i.track ?? '', n: i.minutes ?? 0 })
}

/** Bumped whenever the journey is replaced, so late answers for an old one are dropped. */
let generation = 0

function store(a: ActiveJourney | null, replaced = true) {
  if (replaced) generation++
  activeJourney.value = a
  saveJson(STORAGE_KEY, a)
  if (replaced) {
    journeyUpdatedAt.value = null
    // only the vehicles of this journey
    const ids = new Set(a?.journey.legs.filter(isRide).map((l) => l.tripId))
    journeyTrips.value = Object.fromEntries(Object.entries(journeyTrips.value).filter(([id]) => ids.has(id)))
    void refreshTrips()
  }
}

/** Follows a connection as the journey you are on; false if it has no ride. */
export function followJourney(j: Journey, labels: { fromLabel: string; toLabel: string; via?: string[] }): boolean {
  const a = activeJourneyOf(savedKey(j), j, labels, serverNow())
  if (!a) return false
  store(a)
  return true
}

/** Follows one ride as the journey: from where you got on to where you get off. */
function followRide(ride: JourneyTransitLeg | null): boolean {
  return !!ride && followJourney(journeyOf([ride]), { fromLabel: ride.from.name, toLabel: ride.to.name })
}

/** Follows the ride you are checked in to as a journey: from where you got on to where you get off. */
export async function followCheckin(c: ActiveCheckin): Promise<boolean> {
  try {
    return followRide(checkinRide(c, await fetchTrip(c.tripId)))
  } catch {
    return false
  }
}

/**
 * Checked in to a vehicle directly (`trip`, as loaded for the check-in) with
 * no journey on: that ride becomes the journey you are on. A journey that is
 * on adapts to the check-in instead (see `adaptToCheckin`).
 */
export function followNewCheckin(trip: TripDetails): boolean {
  const c = checkin.value
  if (activeJourney.value || !c || c.tripId !== trip.id) return false
  return followRide(checkinRide(c, trip))
}

export function endJourney() {
  store(null)
}

/** Takes the connection `rest` from the replan point on. */
export function takeAlternative(point: ReplanPoint, rest: Journey) {
  const a = activeJourney.value
  if (!a) return
  store({ ...a, journey: continueWith(point, rest), incomplete: false })
}

/* ---- the goal ---- */

/** Stop id (or position) of the journey's goal; looked up in the live data of its ride where the connection did not have it. */
export async function goalParam(): Promise<string | null> {
  const a = activeJourney.value
  if (!a) return null
  if (a.goal.id) return a.goal.id
  const { tripId, name, scheduled } = a.goal
  if (!tripId) return null
  let trip = journeyTrips.value[tripId]
  if (!trip) {
    try {
      trip = await fetchTrip(tripId)
    } catch {
      return null
    }
  }
  const i = findStop(trip.stops, { name, scheduled, time: scheduled, track: null, trackChanged: false, cancelled: false }, 'arr')
  const stop = trip.stops[i]
  if (!stop) return null
  if (stop.id && activeJourney.value === a) store({ ...a, goal: { ...a.goal, id: stop.id } }, false)
  return stop.id ?? `${stop.lat.toFixed(5)},${stop.lon.toFixed(5)}`
}

/* ---- live data ---- */

let lastRefresh = 0
let refreshing: Promise<boolean> | null = null
/** the journey changed while loading: load again for the new one (`'force'`: as asked for) */
let again: boolean | 'force' = false

/**
 * Loads the live data of the rides still ahead; `force` also for a journey far ahead that was loaded once.
 * False when nothing could be loaded.
 */
function refreshTrips(force = false): Promise<boolean> {
  if (refreshing) {
    again = force ? 'force' : again || true
    return refreshing
  }
  refreshing = loadTrips(force).finally(() => {
    refreshing = null
    if (again) {
      const f = again === 'force'
      again = false
      void refreshTrips(f)
    }
  })
  return refreshing
}

/** Pulled down to refresh: loads the live data now, also of a journey far ahead. False when it failed. */
export async function reloadJourney(): Promise<boolean> {
  journeyNow.value = serverNow()
  const ok = await refreshTrips(true)
  journeyNow.value = serverNow()
  return ok
}

async function loadTrips(force: boolean): Promise<boolean> {
  const a = activeJourney.value
  if (!a) return true
  const gen = generation
  const now = serverNow()
  lastRefresh = now
  const have = journeyTrips.value
  // a journey far ahead is loaded once, then again when it comes close
  if (!force && !journeyCurrent(a, now) && Object.keys(have).length) return true
  const ids = liveJourney(a.journey, have)
    .legs.filter(isRide)
    .filter((l) => (l.to.time ?? l.to.scheduled ?? 0) + AFTER_RIDE_SECONDS > now)
    .map((l) => l.tripId)
  // nothing ahead to load: what there is, is up to date
  if (!ids.length) {
    journeyUpdatedAt.value = now
    return true
  }
  const results = await Promise.allSettled(ids.map((id) => fetchTrip(id)))
  if (gen !== generation) return true
  const next: Record<string, TripDetails> = { ...journeyTrips.value }
  let loaded = false
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      next[ids[i]] = r.value
      loaded = true
    }
  })
  journeyTrips.value = next
  if (loaded) journeyUpdatedAt.value = serverNow()
  return loaded
}

/* ---- checking in to another vehicle ---- */

/** The ride a check-in stands for: from where the vehicle was at check-in to the alighting stop. */
function checkinRide(c: ActiveCheckin, trip: TripDetails) {
  const board = c.boardIndex ?? Math.max(0, nextStopIndex(trip, c.startedAt) - 1)
  return trip.stops[c.alightIndex] && board < c.alightIndex ? rideOnTrip(trip, board, c.alightIndex) : null
}

/**
 * Checked in to a vehicle the journey does not plan (or up to another stop):
 * the journey goes on with that ride and the best connection from its end to
 * the goal. Nothing changes for a journey that lies far ahead or is over.
 */
async function adaptToCheckin(c: ActiveCheckin | null) {
  const a = activeJourney.value
  // a check-in from before the journey was picked is part of the plan (e.g. the bus to the station)
  if (!c || !a || c.startedAt < a.startedAt || !journeyCurrent(a, serverNow())) return
  const gen = generation
  let trip: TripDetails
  try {
    trip = await fetchTrip(c.tripId)
  } catch {
    return
  }
  if (gen !== generation) return
  const ride = checkinRide(c, trip)
  const live = liveJourney(a.journey, journeyTrips.value)
  if (!ride || plannedRide(live, c.tripId, ride.to)) return
  const base = journeyWithRide(live, ride, c.startedAt)

  let rest: Journey | null = null
  if (!sameStop(ride.to, a.goal)) {
    const to = await goalParam()
    const end = trip.stops[c.alightIndex]
    const from = end.id ?? `${end.lat.toFixed(5)},${end.lon.toFixed(5)}`
    if (to && ride.to.time != null) {
      try {
        const plan = await fetchPlan({ from, to, time: ride.to.time })
        rest = bestConnection(plan.journeys, ride.to.time)
      } catch {
        rest = null
      }
    }
    if (gen !== generation) return
  }
  const reached = sameStop(ride.to, a.goal)
  const current = activeJourney.value ?? a
  store({ ...current, journey: rest ? journeyOf([...base.legs, ...rest.legs]) : base, incomplete: !reached && !rest })
  toast(reached || rest ? t('current.adapted', { line: ride.line }) : t('current.adaptedGap', { place: ride.to.name }), 4500)
}

/* ---- storage ---- */

const str = (v: unknown): v is string => typeof v === 'string'
const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function cleanTail(raw: unknown): JourneyWalkLeg | null {
  const j = cleanJourney({ dep: 0, arr: 0, scheduledDep: 0, scheduledArr: 0, transfers: 0, legs: [raw] })
  const leg = j?.legs[0]
  return leg?.kind === 'walk' ? leg : null
}

/** What was stored, as far as it is a journey; null otherwise. */
function cleanActive(raw: unknown): ActiveJourney | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const journey = cleanJourney(r.journey)
  const goal = r.goal as Record<string, unknown> | null
  if (!journey || !str(r.key) || !str(r.fromLabel) || !str(r.toLabel) || !goal || !str(goal.name)) return null
  const g: JourneyGoal = {
    name: goal.name,
    id: str(goal.id) ? goal.id : null,
    tripId: str(goal.tripId) ? goal.tripId : null,
    scheduled: numOrNull(goal.scheduled),
  }
  return {
    key: r.key,
    journey,
    tail: r.tail ? cleanTail(r.tail) : null,
    fromLabel: r.fromLabel,
    toLabel: r.toLabel,
    via: Array.isArray(r.via) ? r.via.filter(str) : [],
    goal: g,
    incomplete: r.incomplete === true,
    startedAt: numOrNull(r.startedAt) ?? serverNow(),
  }
}

/**
 * Keeps the journey going: loads it, ticks the clock, loads live data and
 * watches check-ins. Call once at start; returns a function that stops it.
 */
export function startJourneySync(): () => void {
  let stopped = false
  let stopWatch: (() => void) | null = null

  const tick = () => {
    const now = (journeyNow.value = serverNow())
    const a = activeJourney.value
    if (!a) return
    if (now > journeyExpiresAt(a)) return store(null)
    if (document.visibilityState !== 'visible') return
    if (now - lastRefresh >= (journeyViewOpen.value ? REFRESH_OPEN_SECONDS : REFRESH_SECONDS)) void refreshTrips()
  }
  const timer = setInterval(tick, TICK_MS)
  const onVisible = () => {
    if (document.visibilityState !== 'visible' || !activeJourney.value) return
    journeyNow.value = serverNow()
    void refreshTrips()
  }
  document.addEventListener('visibilitychange', onVisible)
  const onOpen = watch(journeyViewOpen, (open) => {
    if (!open) return
    journeyNow.value = serverNow()
    if (activeJourney.value && serverNow() - lastRefresh >= REFRESH_OPEN_SECONDS) void refreshTrips()
  })

  void loadJson<unknown>(STORAGE_KEY, null).then((raw) => {
    if (stopped) return
    // picked in the meantime: that one wins
    if (!activeJourney.value) {
      const a = cleanActive(raw)
      if (a && serverNow() <= journeyExpiresAt(a)) store(a)
      else if (raw) saveJson(STORAGE_KEY, null)
    }
    journeyRestored.value = true
    journeyNow.value = serverNow()
    // a new check-in (also one picked up after a restart) can change the journey
    stopWatch = watch(
      () => (checkin.value ? `${checkin.value.tripId}|${checkin.value.alightIndex}|${checkin.value.startedAt}` : null),
      (key, old) => key && key !== old && void adaptToCheckin(checkin.value),
      { immediate: true },
    )
  })

  return () => {
    stopped = true
    clearInterval(timer)
    onOpen()
    stopWatch?.()
    document.removeEventListener('visibilitychange', onVisible)
  }
}
