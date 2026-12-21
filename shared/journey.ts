import { RAIL_MODE_GROUPS } from './modes'
import { normalize } from './normalize'
import type { Journey, JourneyLeg, JourneyStop, JourneyTransitLeg, JourneyWalkLeg, TripDetails, TripStop } from './types'

/*
 * The journey you are on ("Fahrt" tab): a connection from the planner, kept up
 * to date with the live data of its vehicles, with where you are right now,
 * what goes wrong on the way and how the rest can be planned anew. Pure logic,
 * no Vue, so it can be tested.
 */

/** Where the journey ends up by vehicle: re-planning heads there. */
export interface JourneyGoal {
  name: string
  /** stop id; null = not known yet (connections saved before ids came along) */
  id: string | null
  /** the ride that reaches it as planned at first, to look the id up in its live data */
  tripId: string | null
  scheduled: number | null
}

export interface ActiveJourney {
  /** savedKey of the connection as it was picked */
  key: string
  /** rides and walks up to the goal, the ones already behind you included */
  journey: Journey
  /** walk from the goal to the address searched for; stays through every change */
  tail: JourneyWalkLeg | null
  fromLabel: string
  toLabel: string
  via: string[]
  goal: JourneyGoal
  /** after a change no onward connection was found: the way from the last ride to the goal is missing */
  incomplete: boolean
  /** server time it was picked */
  startedAt: number
}

/** Live data of the vehicles of a journey, by trip id. */
export type TripsById = Readonly<Record<string, TripDetails>>

export const isRide = (l: JourneyLeg): l is JourneyTransitLeg => l.kind === 'transit'

/** Same station: the same id, else the same name (ids are often platforms of one station). */
export function sameStop(a: { id?: string | null; name: string }, b: { id?: string | null; name: string }): boolean {
  return (!!a.id && a.id === b.id) || normalize(a.name) === normalize(b.name)
}

const stopDep = (s: TripStop) => s.dep ?? s.scheduledDep ?? s.arr ?? s.scheduledArr
const stopArr = (s: TripStop) => s.arr ?? s.scheduledArr ?? s.dep ?? s.scheduledDep

/** A stop of a vehicle's run as a journey sees it, using its departure or its arrival. */
export function journeyStopOf(s: TripStop, use: 'dep' | 'arr', withId = true): JourneyStop {
  const time = use === 'dep' ? stopDep(s) : stopArr(s)
  const scheduled = use === 'dep' ? (s.scheduledDep ?? s.scheduledArr) : (s.scheduledArr ?? s.scheduledDep)
  return {
    ...(withId ? { id: s.id } : {}),
    name: s.name,
    time,
    scheduled: scheduled ?? time,
    track: s.track,
    trackChanged: s.trackChanged ?? false,
    cancelled: s.cancelled,
  }
}

/**
 * Index of a journey's stop in the run of its vehicle, at `from` or later: by
 * id, else by name and planned time, else by name alone. -1 if it is not there.
 */
export function findStop(stops: readonly TripStop[], js: JourneyStop, use: 'dep' | 'arr', from = 0): number {
  const candidates = stops.map((s, i) => ({ s, i })).filter(({ i }) => i >= from)
  const byId = js.id ? candidates.find(({ s }) => s.id === js.id) : undefined
  if (byId) return byId.i
  const named = candidates.filter(({ s }) => normalize(s.name) === normalize(js.name))
  if (js.scheduled != null) {
    const planned = (s: TripStop) => (use === 'dep' ? (s.scheduledDep ?? s.scheduledArr) : (s.scheduledArr ?? s.scheduledDep))
    const timed = named.find(({ s }) => {
      const p = planned(s)
      return p != null && Math.abs(p - js.scheduled!) <= 60
    })
    if (timed) return timed.i
  }
  return named[0]?.i ?? -1
}

/** Where a ride is boarded and left in the run of its vehicle; null if it cannot be told. */
export function rideSpan(leg: JourneyTransitLeg, trip: TripDetails): { board: number; alight: number } | null {
  const board = findStop(trip.stops, leg.from, 'dep')
  if (board < 0) return null
  const alight = findStop(trip.stops, leg.to, 'arr', board + 1)
  return alight > board ? { board, alight } : null
}

/** A ride on `trip` from its stop `board` to its stop `alight`. */
export function rideOnTrip(trip: TripDetails, board: number, alight: number): JourneyTransitLeg {
  const first = trip.stops[0]
  const last = trip.stops[trip.stops.length - 1]
  return {
    kind: 'transit',
    tripId: trip.id,
    line: trip.line,
    mode: trip.mode,
    headsign: trip.headsign,
    operator: trip.operator,
    realtime: trip.realtime,
    cancelled: trip.cancelled,
    from: journeyStopOf(trip.stops[board], 'dep'),
    to: journeyStopOf(trip.stops[alight], 'arr'),
    intermediate: trip.stops.slice(board + 1, alight).map((s) => journeyStopOf(s, 'arr')),
    runStart: first ? stopDep(first) : null,
    runEnd: last ? stopArr(last) : null,
  }
}

/**
 * The track as the live data has it. Moved away from the one in the journey
 * counts as changed too; where the live data cannot tell (older data), a
 * change the journey knew of stays. Live data without a track keeps the
 * journey's: the server fills in tracks from DB only for the next stops of a run.
 */
function withTrack(fresh: JourneyStop, old: JourneyStop, known: boolean): JourneyStop {
  if (!fresh.track && old.track) return { ...fresh, id: fresh.id ?? old.id ?? null, track: old.track, trackChanged: old.trackChanged ?? false }
  const moved = !!fresh.track && !!old.track && fresh.track !== old.track
  return { ...fresh, id: fresh.id ?? old.id ?? null, trackChanged: moved || (known ? fresh.trackChanged : old.trackChanged) }
}

/** A ride with the times, tracks and cancellations from the live data of its vehicle. */
export function applyTrip(leg: JourneyTransitLeg, trip: TripDetails): JourneyTransitLeg {
  const span = rideSpan(leg, trip)
  if (!span) return leg
  const fresh = rideOnTrip(trip, span.board, span.alight)
  const known = (i: number) => trip.stops[i].trackChanged !== undefined
  return { ...fresh, from: withTrack(fresh.from, leg.from, known(span.board)), to: withTrack(fresh.to, leg.to, known(span.alight)) }
}

/** Consecutive rides on the same vehicle become one (e.g. staying on board in a new plan). */
export function mergeRides(legs: readonly JourneyLeg[]): JourneyLeg[] {
  const out: JourneyLeg[] = []
  for (const leg of legs) {
    const prev = out[out.length - 1]
    if (prev && isRide(prev) && isRide(leg) && prev.tripId === leg.tripId) {
      out[out.length - 1] = { ...prev, to: leg.to, intermediate: [...prev.intermediate, prev.to, ...leg.intermediate] }
    } else out.push(leg)
  }
  return out
}

const walkSeconds = (legs: readonly JourneyLeg[]) => legs.reduce((s, l) => s + (l.kind === 'walk' ? l.arr - l.dep : 0), 0)

/** A journey around `legs`: start, end and transfers worked out from its rides, walks added on. */
export function journeyOf(legs: readonly JourneyLeg[]): Journey {
  const list = mergeRides(legs)
  const first = list.findIndex(isRide)
  if (first < 0) {
    const dep = list[0]?.kind === 'walk' ? list[0].dep : 0
    const end = list[list.length - 1]
    const arr = end?.kind === 'walk' ? end.arr : dep
    return { dep, arr, scheduledDep: dep, scheduledArr: arr, transfers: 0, legs: list }
  }
  let last = first
  list.forEach((l, i) => isRide(l) && (last = i))
  const a = list[first] as JourneyTransitLeg
  const b = list[last] as JourneyTransitLeg
  const before = walkSeconds(list.slice(0, first))
  const after = walkSeconds(list.slice(last + 1))
  const depAt = a.from.time ?? a.from.scheduled ?? 0
  const arrAt = b.to.time ?? b.to.scheduled ?? depAt
  return {
    dep: depAt - before,
    arr: arrAt + after,
    scheduledDep: (a.from.scheduled ?? depAt) - before,
    scheduledArr: (b.to.scheduled ?? arrAt) + after,
    transfers: list.filter(isRide).length - 1,
    legs: list,
  }
}

/** The journey with the live data of its vehicles. */
export function liveJourney(j: Journey, trips: TripsById): Journey {
  return journeyOf(j.legs.map((l) => (isRide(l) && trips[l.tripId] ? applyTrip(l, trips[l.tripId]) : l)))
}

/** Splits off the walk after the last ride (to an address); it stays the same whatever happens before. */
export function splitTail(j: Journey): { journey: Journey; tail: JourneyWalkLeg | null } {
  const last = j.legs[j.legs.length - 1]
  if (!last || last.kind !== 'walk' || !j.legs.some(isRide)) return { journey: j, tail: null }
  return { journey: journeyOf(j.legs.slice(0, -1)), tail: last }
}

/** The tail walk after the journey's last ride, moved to when it really starts. */
export function shiftedTail(j: Journey, tail: JourneyWalkLeg | null): JourneyWalkLeg | null {
  if (!tail) return null
  const start = j.arr
  return { ...tail, dep: start, arr: start + (tail.arr - tail.dep) }
}

/**
 * What "Fahrt starten" on the connection `key` does while journey `a` is on (at `pos`): the same
 * connection opens as it goes now; another one replaces a journey still on its way only once asked
 * (not yet at its goal, or with the way there missing); else it starts right away.
 */
export function startMode(a: ActiveJourney | null, pos: JourneyPosition | null, key: string): 'start' | 'open' | 'ask' {
  if (!a) return 'start'
  if (a.key === key) return 'open'
  return pos?.kind === 'end' && !a.incomplete ? 'start' : 'ask'
}

/** Picks a connection as the journey you are on. Null for one without any ride. */
export function activeJourneyOf(
  key: string,
  j: Journey,
  labels: { fromLabel: string; toLabel: string; via?: string[] },
  now: number,
): ActiveJourney | null {
  const { journey, tail } = splitTail(j)
  const rides = journey.legs.filter(isRide)
  const last = rides[rides.length - 1]
  if (!last) return null
  return {
    key,
    journey,
    tail,
    fromLabel: labels.fromLabel,
    toLabel: labels.toLabel,
    via: labels.via ?? [],
    goal: { name: last.to.name, id: last.to.id ?? null, tripId: last.tripId, scheduled: last.to.scheduled },
    incomplete: false,
    startedAt: now,
  }
}

/* ---- where you are ---- */

export type JourneyPosition =
  /** before the first ride (`leg`) */
  | { kind: 'before'; leg: number }
  /** on the ride `leg` */
  | { kind: 'ride'; leg: number }
  /** changing to the ride `leg` */
  | { kind: 'change'; leg: number }
  /** all rides done */
  | { kind: 'end' }

/** The ride cannot be boarded where the journey gets on it: it falls out, or does not stop there. */
export const unboardable = (l: JourneyTransitLeg) => l.cancelled || l.from.cancelled

/**
 * Index of the ride you are on: the one you are checked in to, else the one the clock says. A ride
 * that cannot be boarded you are not on, whatever the clock says: until it would arrive, you still
 * wait for it where it should have been boarded.
 */
export function journeyPosition(j: Journey, now: number, checkedInTrip: string | null = null): JourneyPosition {
  const rides = j.legs.map((l, i) => ({ l, i })).filter((r): r is { l: JourneyTransitLeg; i: number } => isRide(r.l))
  const onBoard = checkedInTrip ? rides.find((r) => r.l.tripId === checkedInTrip) : undefined
  if (onBoard) return { kind: 'ride', leg: onBoard.i }
  for (const [n, r] of rides.entries()) {
    const waiting = { kind: n === 0 ? 'before' : 'change', leg: r.i } as const
    if (now < (r.l.from.time ?? r.l.from.scheduled ?? 0)) return waiting
    if (now < (r.l.to.time ?? r.l.to.scheduled ?? 0)) return unboardable(r.l) ? waiting : { kind: 'ride', leg: r.i }
  }
  return { kind: 'end' }
}

/** The next stop of a vehicle in its run (the one it stands at, or heads to). -1 = its run is over. */
export function nextStopIndex(trip: TripDetails, now: number): number {
  return trip.stops.findIndex((s, i) => {
    const leaves = i === trip.stops.length - 1 ? stopArr(s) : stopDep(s)
    return leaves != null && now <= leaves
  })
}

/* ---- what goes wrong ---- */

export type IssueKind = 'cancelled' | 'skipped' | 'missed' | 'tight' | 'track' | 'late' | 'gap'

export interface JourneyIssue {
  kind: IssueKind
  /** problem: the journey does not work like this; warning: it does, but watch out */
  severity: 'problem' | 'warning'
  /** the leg it is about */
  leg: number
  place: string | null
  line: string | null
  track?: string | null
  /** minutes: of the delay at the goal, or left for a tight change */
  minutes?: number
}

const PROBLEM: Record<IssueKind, boolean> = { cancelled: true, skipped: true, missed: true, gap: true, tight: false, track: false, late: false }
/** less time than this left for a change that got shorter than planned: tight */
export const TIGHT_SECONDS = 120
/** this late at the goal and more: worth a word */
export const LATE_SECONDS = 5 * 60

/** Time to change from `a` to the ride after it, as it is now and as planned, and the walking it needs. */
export function changeTimes(j: Journey, prev: number, next: number) {
  const a = j.legs[prev] as JourneyTransitLeg
  const b = j.legs[next] as JourneyTransitLeg
  return {
    available: (b.from.time ?? 0) - (a.to.time ?? 0),
    planned: (b.from.scheduled ?? 0) - (a.to.scheduled ?? 0),
    needed: walkSeconds(j.legs.slice(prev + 1, next)),
  }
}

/**
 * The change from ride `a` to ride `b` stays at one track: the same station and the same track
 * (or bay: a train's track 1 is not a bus's bay 1). False while either track is unknown.
 */
export function sameTrack(a: JourneyTransitLeg, b: JourneyTransitLeg): boolean {
  const x = a.to.track
  const y = b.from.track
  return (
    !!x &&
    !!y &&
    normalize(x) === normalize(y) &&
    RAIL_MODE_GROUPS.has(a.mode) === RAIL_MODE_GROUPS.has(b.mode) &&
    sameStop(a.to, b.from)
  )
}

/**
 * Everything on the rest of the journey that does not work as planned:
 * problems first, then in the order they come. A ride that does not stop where
 * it is boarded stays a problem after its time there (you cannot be on it),
 * unless you are checked in to it (`checkedInTrip`) and it has left: then you got on after all.
 */
export function journeyIssues(j: Journey, now: number, incomplete = false, checkedInTrip: string | null = null): JourneyIssue[] {
  const out: JourneyIssue[] = []
  const add = (kind: IssueKind, leg: number, extra: Partial<JourneyIssue> = {}) =>
    out.push({ kind, severity: PROBLEM[kind] ? 'problem' : 'warning', leg, place: null, line: null, ...extra })

  let prev: number | null = null
  j.legs.forEach((l, i) => {
    if (!isRide(l)) return
    const before = prev
    prev = i
    const over = (l.to.time ?? l.to.scheduled ?? 0) <= now
    if (over) return
    const departed = (l.from.time ?? l.from.scheduled ?? 0) <= now
    const line = l.line
    if (l.cancelled) add('cancelled', i, { line })
    else if (l.from.cancelled && !(departed && checkedInTrip === l.tripId)) add('skipped', i, { line, place: l.from.name })
    else if (l.to.cancelled) add('skipped', i, { line, place: l.to.name })
    else if (l.from.trackChanged && l.from.track && !departed) add('track', i, { line, place: l.from.name, track: l.from.track })

    if (before === null || departed) return
    const a = j.legs[before] as JourneyTransitLeg
    if (a.cancelled || l.cancelled) return
    const c = changeTimes(j, before, i)
    const spare = c.available - c.needed
    // cannot be made only once no time is left at all; a way longer than the time left is tight (hard to make), not lost:
    // people run, and connections wait
    if (c.available <= 0) add('missed', i, { place: a.to.name, line })
    else if (spare < 0 || (spare < TIGHT_SECONDS && c.available < c.planned))
      add('tight', i, { place: a.to.name, line, minutes: Math.max(0, Math.floor(spare / 60)) })
  })

  const rides = j.legs.filter(isRide)
  const last = rides[rides.length - 1]
  if (incomplete && last) add('gap', j.legs.length - 1, { place: last.to.name })
  else if (last && (last.to.time ?? 0) > now && last.to.time != null && last.to.scheduled != null) {
    const late = last.to.time - last.to.scheduled
    if (late >= LATE_SECONDS && !last.cancelled) add('late', j.legs.lastIndexOf(last), { minutes: Math.round(late / 60) })
  }
  return out.sort((x, y) => Number(PROBLEM[y.kind]) - Number(PROBLEM[x.kind]) || x.leg - y.leg)
}

/* ---- planning the rest anew ---- */

/**
 * After which ride the course offers other ways for the rest: the one you are
 * on (or, before the start and while changing, the one you take next). None
 * once all rides are done, none while the way to the goal is missing (the gap
 * offers them there), and none checked in to the last ride to the goal.
 */
export function alternativesAfter(j: Journey, pos: JourneyPosition, checkedInTrip: string | null, incomplete = false): number | null {
  if (pos.kind === 'end' || incomplete) return null
  const rides = j.legs.filter(isRide)
  const last = rides[rides.length - 1]
  if (last && checkedInTrip === last.tripId) return null
  return pos.leg
}

/** Where the rest of a journey can be planned from: the legs that stay, then a stop and the time you are there. */
export interface ReplanPoint {
  /** stop id, or "lat,lon" for a stop without one */
  param: string
  name: string
  /** epoch seconds: no connection before this */
  time: number
  /** what stays of the journey: what lies behind you, and the ride you are on up to `name` */
  keep: JourneyLeg[]
}

/** Before the first ride: alternatives from a little before its planned departure. */
export const BEFORE_START_SECONDS = 10 * 60

const placeParam = (s: { id?: string | null; lat?: number; lon?: number } | null | undefined): string | null =>
  s?.id ? s.id : s && s.lat != null && s.lon != null ? `${s.lat.toFixed(5)},${s.lon.toFixed(5)}` : null

/** Stop id (or position) of where a ride is boarded or left, from the journey or the live data of its vehicle. */
export function rideStopParam(leg: JourneyTransitLeg, end: 'from' | 'to', trips: TripsById): string | null {
  if (leg[end].id) return leg[end].id!
  const trip = trips[leg.tripId]
  const span = trip && rideSpan(leg, trip)
  return span ? placeParam(trip.stops[end === 'from' ? span.board : span.alight]) : null
}

/**
 * Where to plan the rest of the journey from. On a ride: its next stop (the
 * first place you can get off), so staying on board is one of the answers too.
 * Changing: the stop where you got off. Before the start: the first ride's
 * stop. All rides done: the end of the last one if the way on to the goal is
 * missing (`incomplete`), else null. Null as well when the stop cannot be told.
 */
export function replanPoint(j: Journey, pos: JourneyPosition, trips: TripsById, now: number, incomplete = false): ReplanPoint | null {
  if (pos.kind === 'end') {
    if (!incomplete || !j.legs.some(isRide)) return null
    return fromBoarding(j, j.legs.length, trips, now)
  }
  const leg = j.legs[pos.leg] as JourneyTransitLeg

  if (pos.kind === 'ride') {
    const trip = trips[leg.tripId]
    const span = trip && rideSpan(leg, trip)
    if (trip && span) {
      const next = nextStopIndex(trip, now)
      // not on its way yet: planned from where it is boarded, like before a ride
      if (next >= 0 && next <= span.board) return fromBoarding(j, pos.leg, trips, now)
      const at = next < 0 ? span.alight : Math.min(next, span.alight)
      const stop = trip.stops[at]
      const param = placeParam(stop)
      if (!param) return null
      const cut = applyTrip(leg, trip)
      const ride = at === span.alight ? cut : { ...rideOnTrip(trip, span.board, at), from: cut.from }
      return { param, name: stop.name, time: Math.max(now, stopArr(stop) ?? now), keep: [...j.legs.slice(0, pos.leg), ride] }
    }
    const param = rideStopParam(leg, 'to', trips)
    if (!param) return null
    return { param, name: leg.to.name, time: Math.max(now, leg.to.time ?? now), keep: j.legs.slice(0, pos.leg + 1) }
  }

  return fromBoarding(j, pos.leg, trips, now)
}

/** Planning before ride `index`: from where the ride before ended, or (before the first) from where it is boarded. */
function fromBoarding(j: Journey, index: number, trips: TripsById, now: number): ReplanPoint | null {
  let prev = -1
  for (let i = index - 1; i >= 0; i--) {
    if (isRide(j.legs[i])) {
      prev = i
      break
    }
  }
  if (prev >= 0) {
    const a = j.legs[prev] as JourneyTransitLeg
    const param = rideStopParam(a, 'to', trips)
    if (!param) return null
    return { param, name: a.to.name, time: Math.max(now, a.to.time ?? now), keep: j.legs.slice(0, prev + 1) }
  }
  const leg = j.legs[index] as JourneyTransitLeg
  const param = rideStopParam(leg, 'from', trips)
  if (!param) return null
  const walk = walkSeconds(j.legs.slice(0, index))
  const planned = (leg.from.scheduled ?? leg.from.time ?? now) - BEFORE_START_SECONDS
  return { param, name: leg.from.name, time: Math.max(now + walk, planned), keep: j.legs.slice(0, index) }
}

/** The rides of a connection, as trip ids: two connections with the same ones are the same way. */
export const rideKey = (legs: readonly JourneyLeg[]) => legs.filter(isRide).map((l) => l.tripId).join(',')

/** Two connections go the same way: the same vehicles, left at the same stops. */
export function sameWay(a: readonly JourneyLeg[], b: readonly JourneyLeg[]): boolean {
  const ra = a.filter(isRide)
  const rb = b.filter(isRide)
  return ra.length === rb.length && ra.every((r, i) => r.tripId === rb[i].tripId && sameStop(r.to, rb[i].to))
}

/** The journey as it continues from a replan point with the connection `rest`. */
export function continueWith(point: ReplanPoint, rest: Journey): Journey {
  return journeyOf([...point.keep, ...rest.legs])
}

/** The best way on from a list of connections: earliest at the goal, then fewest changes. */
export function bestConnection(journeys: readonly Journey[], after: number): Journey | null {
  const usable = journeys.filter((j) => j.legs.some(isRide) && j.dep >= after - 60)
  return [...usable].sort((a, b) => a.arr - b.arr || a.transfers - b.transfers || b.dep - a.dep)[0] ?? null
}

/* ---- checking in to a vehicle ---- */

/** Whether checking in to `tripId` until `alight` is what the journey plans (no change needed). */
export function plannedRide(j: Journey, tripId: string, alight: { id?: string | null; name: string }): boolean {
  return j.legs.some((l) => isRide(l) && l.tripId === tripId && sameStop(l.to, alight))
}

/** The legs that are done by `time`: up to the last ride that has arrived (nothing before it is undone). */
export function legsDoneBy(j: Journey, time: number): JourneyLeg[] {
  let last = -1
  j.legs.forEach((l, i) => {
    if (isRide(l) && (l.to.time ?? l.to.scheduled ?? Infinity) <= time) last = i
  })
  return j.legs.slice(0, last + 1)
}

/**
 * Checked in to another vehicle (or the same one up to another stop): what
 * stays of the journey, followed by that ride. The rest is planned from its end.
 * Where the new ride is boarded tells how far you came: a ride of the journey
 * that ends there is behind you even ahead of its time, one that passes
 * through it was left there.
 */
export function journeyWithRide(j: Journey, ride: JourneyTransitLeg, checkedInAt: number): Journey {
  let kept = legsDoneBy(j, checkedInAt)
  for (let i = j.legs.length - 1; i >= kept.length; i--) {
    const l = j.legs[i]
    if (!isRide(l) || l.tripId === ride.tripId) continue
    if (sameStop(l.to, ride.from)) {
      kept = j.legs.slice(0, i + 1)
      break
    }
    const k = l.intermediate.findIndex((s) => sameStop(s, ride.from))
    if (k >= 0) {
      kept = [...j.legs.slice(0, i), { ...l, to: l.intermediate[k], intermediate: l.intermediate.slice(0, k) }]
      break
    }
  }
  const done = kept.filter((l) => !(isRide(l) && l.tripId === ride.tripId))
  return journeyOf([...done, ride])
}

/* ---- starting a journey while checked in ---- */

/**
 * Whether starting the connection `j` while checked in to `checkedInTrip` asks first what becomes
 * of the check-in (check out, or build the vehicle into the journey): `j` does not take that
 * vehicle and starts soon enough to have to do with it, like the check-ins a journey adapts to.
 */
export function checkinOutside(j: Journey, checkedInTrip: string | null, now: number): boolean {
  if (!checkedInTrip || j.legs.some((l) => isRide(l) && l.tripId === checkedInTrip)) return false
  return now >= j.dep - JOURNEY_LEAD_SECONDS
}

const at = (s: JourneyStop) => s.time ?? s.scheduled ?? 0

/**
 * Where a vehicle meets the connection `j`: its stop to get off at (one of `options`), then the
 * legs of `j` from there. The first place on `j` the vehicle reaches in time wins, so as much of
 * `j` as possible stays: where a ride of `j` is boarded, where it passes through (boarded there on
 * its way), or where it ends (the walk after it stays, and the next ride has to be reached).
 */
function joinPoint(j: Journey, options: readonly { index: number; stop: TripStop }[]): { alight: number; legs: JourneyLeg[] } | null {
  const reach = (s: { id?: string | null; name: string }, by: number) =>
    options.find((o) => sameStop(o.stop, s) && (stopArr(o.stop) ?? Infinity) <= by)
  for (const [i, l] of j.legs.entries()) {
    if (!isRide(l)) continue
    const board = reach(l.from, at(l.from))
    if (board) return { alight: board.index, legs: j.legs.slice(i) }
    for (const [k, s] of l.intermediate.entries()) {
      const on = !s.cancelled && reach(s, at(s))
      if (on) return { alight: on.index, legs: [{ ...l, from: s, intermediate: l.intermediate.slice(k + 1) }, ...j.legs.slice(i + 1)] }
    }
    const rest = j.legs.slice(i + 1)
    const next = rest.findIndex(isRide)
    const by = next < 0 ? Infinity : at((rest[next] as JourneyTransitLeg).from) - walkSeconds(rest.slice(0, next))
    const end = reach(l.to, by)
    if (end) return { alight: end.index, legs: rest }
  }
  return null
}

/**
 * The connection `j`, picked while checked in to `trip` (boarded at its stop `board`, getting off
 * at `alight`), with that vehicle built in: the ride up to where it meets `j` (a stop still ahead,
 * no later than `alight`), then `j` from there; `alight` is that stop then. Null when the vehicle
 * meets `j` nowhere in time: then the rest is planned from where the check-in gets off.
 */
export function joinCheckin(
  j: Journey,
  trip: TripDetails,
  board: number,
  alight: number,
  now: number,
): { journey: Journey; alight: number } | null {
  const next = nextStopIndex(trip, now)
  if (next < 0) return null
  const options = trip.stops
    .map((stop, index) => ({ stop, index }))
    .filter(({ stop, index }) => index > board && index >= next && index <= alight && !stop.cancelled)
  const p = joinPoint(j, options)
  return p && { journey: journeyOf([rideOnTrip(trip, board, p.alight), ...p.legs]), alight: p.alight }
}

/** A journey is worth following while it lies this close ahead, or is not over yet. */
export const JOURNEY_LEAD_SECONDS = 2 * 3600
/** It is put away this long after it ended. */
export const JOURNEY_KEEP_SECONDS = 3600

/** Whether a check-in now has to do with the journey: it has started or starts soon, and is not over. */
export function journeyCurrent(a: ActiveJourney, now: number): boolean {
  const end = Math.max(a.journey.arr, a.journey.scheduledArr) + (a.tail ? a.tail.arr - a.tail.dep : 0)
  return now >= a.journey.dep - JOURNEY_LEAD_SECONDS && now <= end + 30 * 60
}

/** A ride's live data is still loaded this long after it arrived. */
export const AFTER_RIDE_SECONDS = 10 * 60

/** The vehicles whose live data is still loaded: of the rides that have not arrived (long) ago. `j` with its live data. */
export function liveTripIds(j: Journey, now: number): string[] {
  return j.legs
    .filter(isRide)
    .filter((l) => (l.to.time ?? l.to.scheduled ?? 0) + AFTER_RIDE_SECONDS > now)
    .map((l) => l.tripId)
}

/**
 * When the live data of the journey is from (server time, epoch seconds): the oldest answer
 * of the vehicles still loaded, so one that could not be loaded again shows; once all rides
 * are over, the newest answer. Null before any data came.
 */
export function journeyDataTime(j: Journey, trips: TripsById, now: number): number | null {
  const loaded = (ids: string[]) => ids.map((id) => trips[id]?.generatedAt).filter((t): t is number => t != null)
  const live = loaded(liveTripIds(j, now))
  if (live.length) return Math.min(...live)
  const all = loaded(j.legs.filter(isRide).map((l) => l.tripId))
  return all.length ? Math.max(...all) : null
}

/** When the journey can be put away. */
export function journeyExpiresAt(a: ActiveJourney): number {
  const end = Math.max(a.journey.arr, a.journey.scheduledArr) + (a.tail ? a.tail.arr - a.tail.dep : 0)
  return end + JOURNEY_KEEP_SECONDS
}

/**
 * Stops worth getting off at when checking in to `tripId` during a journey:
 * where the journey plans to leave that vehicle, else where it can be joined
 * again (stops of rides still ahead) or its goal.
 */
export function suggestedAlights(
  j: Journey,
  goal: JourneyGoal,
  tripId: string,
  options: readonly { index: number; stop: TripStop }[],
  now: number,
): number[] {
  const rides = j.legs.filter(isRide)
  const own = rides.find((r) => r.tripId === tripId)
  const ahead = rides.filter((r) => (r.to.time ?? r.to.scheduled ?? 0) > now)
  const targets: { id?: string | null; name: string }[] = own ? [own.to] : [...ahead.flatMap((r) => [r.from, r.to]), goal]
  return options.filter((o) => targets.some((s) => sameStop(o.stop, s))).map((o) => o.index)
}

/* ---- what to do now ---- */

/** From this long before a ride leaves you can be on board: check-in is offered then. */
export const BOARDING_SECONDS = 3 * 60
/** Before the start: "set off to the stop" from this long before you have to leave. */
export const SET_OFF_SECONDS = 30 * 60

export type JourneyGuide =
  /**
   * Before the first ride (`ride`): `leaveIn` until you have to set off (walks
   * included), `departsIn` until it leaves; `setOff`: time to make your way to it.
   */
  | { kind: 'start'; ride: number; leaveIn: number; departsIn: number; setOff: boolean; boarding: boolean }
  /** Changing at `at` to the ride `ride`, which leaves in `departsIn`. */
  | { kind: 'change'; ride: number; at: string; departsIn: number; boarding: boolean }
  /** On the ride `ride`: in `in` the next change at `at` (to the ride `next`), or the arrival there when `next` is null. */
  | { kind: 'onboard'; ride: number; checkedIn: boolean; next: number | null; at: string; in: number }
  /** All rides done: `in` until the walk to the address is done too. */
  | { kind: 'walk'; in: number }

const leaves = (s: JourneyStop) => s.time ?? s.scheduled ?? 0

/**
 * What the journey asks of you right now, for the line on top of it: when and
 * where to set off, where to change, when to get off. `boarding`: the ride
 * leaves so soon that you may be on board already (time to check in). Null
 * when there is nothing to do (arrived, or the way on is missing).
 */
export function journeyGuide(
  j: Journey,
  pos: JourneyPosition,
  now: number,
  checkedInTrip: string | null,
  tail: JourneyWalkLeg | null = null,
): JourneyGuide | null {
  if (pos.kind === 'end') {
    return tail && tail.arr > now ? { kind: 'walk', in: tail.arr - now } : null
  }
  const leg = j.legs[pos.leg] as JourneyTransitLeg
  const departsIn = leaves(leg.from) - now
  const boarding = departsIn <= BOARDING_SECONDS && checkedInTrip !== leg.tripId && !leg.cancelled

  if (pos.kind === 'before') {
    const leaveIn = departsIn - walkSeconds(j.legs.slice(0, pos.leg))
    return { kind: 'start', ride: pos.leg, leaveIn, departsIn, setOff: leaveIn <= SET_OFF_SECONDS, boarding }
  }
  if (pos.kind === 'change') {
    let prev = pos.leg - 1
    while (prev >= 0 && !isRide(j.legs[prev])) prev--
    const at = prev >= 0 ? (j.legs[prev] as JourneyTransitLeg).to.name : leg.from.name
    return { kind: 'change', ride: pos.leg, at, departsIn, boarding }
  }
  let next: number | null = null
  for (let i = pos.leg + 1; i < j.legs.length; i++) {
    if (isRide(j.legs[i])) {
      next = i
      break
    }
  }
  const arrives = leg.to.time ?? leg.to.scheduled ?? now
  return { kind: 'onboard', ride: pos.leg, checkedIn: checkedInTrip === leg.tripId, next, at: leg.to.name, in: Math.max(0, arrives - now) }
}
