import { delayArea } from '../../shared/delays'
import { distance } from '../../shared/geo'
import { toModeGroup } from '../../shared/modes'
import { decodePolyline } from '../../shared/polyline'
import type { Journey, JourneyLeg, JourneyPlan, JourneyStop, UsualDelay } from '../../shared/types'
import { MAX_VIA_STAY, MAX_VIAS } from '../../shared/via'
import type { DelayQuestion } from './delays'
import { toEpoch, type UpPlace, type UpPlan, type UpPlanItinerary, type UpPlanLeg } from './upstream'

/** Names MOTIS gives to coordinate start/end points. */
const PLACEHOLDER_NAMES = new Set(['START', 'END'])

function placeName(p: UpPlace): string | null {
  return PLACEHOLDER_NAMES.has(p.name) ? null : p.name
}

/** `withId`: where a ride is boarded or left (to plan onwards from there) and the stops in between (to open them). */
function toJourneyStop(p: UpPlace, use: 'dep' | 'arr', withId = false): JourneyStop {
  const actual = use === 'dep' ? (p.departure ?? p.arrival) : (p.arrival ?? p.departure)
  const scheduled = use === 'dep' ? (p.scheduledDeparture ?? p.scheduledArrival) : (p.scheduledArrival ?? p.scheduledDeparture)
  const track = p.track ?? p.scheduledTrack ?? null
  return {
    ...(withId ? { id: p.stopId ?? null } : {}),
    name: p.name,
    time: toEpoch(actual) ?? toEpoch(scheduled),
    scheduled: toEpoch(scheduled) ?? toEpoch(actual),
    track,
    trackChanged: !!p.track && !!p.scheduledTrack && p.track !== p.scheduledTrack,
    cancelled: p.cancelled ?? false,
  }
}

/**
 * How far a walk is, in meters. MOTIS leaves `distance` out on many walks
 * between two rides (the footpaths of a change): then the length of its path,
 * or else the straight line from one end to the other. null when unknown or 0.
 */
function walkDistance(leg: UpPlanLeg): number | null {
  if (typeof leg.distance === 'number') return Math.round(leg.distance) || null
  let coords: [number, number][] = []
  if (leg.legGeometry?.points) {
    try {
      coords = decodePolyline(leg.legGeometry.points, leg.legGeometry.precision)
    } catch {
      coords = []
    }
  }
  if (coords.length < 2) coords = [[leg.from.lon, leg.from.lat], [leg.to.lon, leg.to.lat]]
  if (!coords.every(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat))) return null
  let m = 0
  for (let i = 1; i < coords.length; i++) m += distance(coords[i - 1], coords[i])
  return Math.round(m) || null
}

const lineOf = (leg: UpPlanLeg) => (leg.displayName || leg.routeShortName || '').trim()

/** How late the vehicles of a plan usually are where one gets off, by leg. */
export type UsualDelays = ReadonlyMap<UpPlanLeg, UsualDelay>

/** What to ask the delay statistics about a plan: every ride, at the stop and time one gets off. */
export function delayQuestions(plan: UpPlan): { leg: UpPlanLeg; question: DelayQuestion }[] {
  return plan.itineraries.flatMap((it) =>
    it.legs.flatMap((leg) => {
      const line = lineOf(leg)
      const mode = toModeGroup(leg.mode, line)
      const at = toEpoch(leg.to.scheduledArrival ?? leg.to.arrival)
      return leg.tripId && mode && at !== null ? [{ leg, question: { mode, line, area: delayArea(leg.to.lat, leg.to.lon), at } }] : []
    }),
  )
}

/** null = a vehicle we cannot show (e.g. a ferry), so the whole connection is dropped. */
function toLeg(leg: UpPlanLeg, usualDelays?: UsualDelays): JourneyLeg | null {
  const line = lineOf(leg)
  const group = toModeGroup(leg.mode, line)
  if (group && leg.tripId) {
    const from = toJourneyStop(leg.from, 'dep', true)
    const to = toJourneyStop(leg.to, 'arr', true)
    const runStart = leg.tripFrom ? toJourneyStop(leg.tripFrom, 'dep').time : null
    const runEnd = leg.tripTo ? toJourneyStop(leg.tripTo, 'arr').time : null
    const usual = usualDelays?.get(leg)
    return {
      kind: 'transit',
      tripId: leg.tripId,
      line: line || '?',
      mode: group,
      headsign: leg.headsign?.trim() || null,
      operator: leg.agencyName?.trim() || null,
      realtime: leg.realTime ?? false,
      cancelled: leg.cancelled ?? false,
      from,
      to,
      intermediate: (leg.intermediateStops ?? []).map((p) => toJourneyStop(p, 'arr', true)),
      runStart: runStart ?? from.time,
      runEnd: runEnd ?? to.time,
      ...(usual ? { usual } : {}),
    }
  }
  if (leg.tripId) return null
  // walking (or any other way of getting around without a timetable)
  const dep = toEpoch(leg.startTime)
  const arr = toEpoch(leg.endTime)
  if (dep === null || arr === null) return null
  return {
    kind: 'walk',
    from: placeName(leg.from),
    to: placeName(leg.to),
    dep,
    arr,
    distance: walkDistance(leg),
  }
}

/**
 * Timetable start and end of a connection. Walks have no timetable: MOTIS shifts
 * them along with a delayed vehicle and reports the shifted time as "scheduled"
 * too, so a walk to a late train would look punctual. Derive the ends from the
 * first and last ride instead, with the walks around them added on.
 */
function scheduledEnds(legs: JourneyLeg[], dep: number, arr: number): { scheduledDep: number; scheduledArr: number } {
  const firstRide = legs.findIndex((l) => l.kind === 'transit')
  if (firstRide < 0) return { scheduledDep: dep, scheduledArr: arr }
  let lastRide = firstRide
  legs.forEach((l, i) => {
    if (l.kind === 'transit') lastRide = i
  })
  const first = legs[firstRide]
  const last = legs[lastRide]
  if (first.kind !== 'transit' || last.kind !== 'transit') return { scheduledDep: dep, scheduledArr: arr }
  const walkBefore = (first.from.time ?? dep) - dep
  const walkAfter = arr - (last.to.time ?? arr)
  return {
    scheduledDep: (first.from.scheduled ?? first.from.time ?? dep) - walkBefore,
    scheduledArr: (last.to.scheduled ?? last.to.time ?? arr) + walkAfter,
  }
}

function toJourney(it: UpPlanItinerary, usualDelays?: UsualDelays): Journey | null {
  const legs: JourneyLeg[] = []
  for (const raw of it.legs) {
    const leg = toLeg(raw, usualDelays)
    if (!leg) return null
    // zero-length walks (same stop) carry no information
    if (leg.kind === 'walk' && leg.arr <= leg.dep) continue
    legs.push(leg)
  }
  const dep = toEpoch(it.startTime)
  const arr = toEpoch(it.endTime)
  if (legs.length === 0 || dep === null || arr === null) return null
  return {
    dep,
    arr,
    ...scheduledEnds(legs, dep, arr),
    transfers: it.transfers,
    legs,
  }
}

export function buildJourneyPlan(plan: UpPlan, usualDelays?: UsualDelays): JourneyPlan {
  let journeys = plan.itineraries.map((it) => toJourney(it, usualDelays)).filter((j): j is Journey => j !== null)
  // places within walking distance: no ride at all, but the walk is still an answer
  if (journeys.length === 0) journeys = (plan.direct ?? []).map((it) => toJourney(it)).filter((j): j is Journey => j !== null)
  journeys.sort((a, b) => a.dep - b.dep || a.arr - b.arr)
  return {
    journeys,
    earlier: plan.previousPageCursor || null,
    later: plan.nextPageCursor || null,
  }
}

export interface PlanVia {
  /** stop id */
  id: string
  /** minimum stay in minutes; 0 = staying on board is fine */
  stay: number
}

const STAY = /^\d{1,4}$/

/**
 * Via stops of a connection search: `via` (repeated, stop ids, at most
 * MAX_VIAS) and optionally `viaStay` (repeated, minutes, one per via).
 * null = invalid: too many, coordinates instead of a stop, a stay out of range,
 * or the same place twice in a row (start, vias, destination).
 */
export function parseVias(params: URLSearchParams, from: string, to: string): PlanVia[] | null {
  const ids = params.getAll('via').map((v) => v.trim())
  const stays = params.getAll('viaStay').map((s) => s.trim())
  if (ids.length > MAX_VIAS) return null
  // the upstream joins them with commas (and takes no coordinates anyway)
  if (ids.some((id) => id.length === 0 || id.length > 200 || id.includes(','))) return null
  if (stays.length > 0 && stays.length !== ids.length) return null
  const vias = ids.map((id, i) => ({ id, stay: stays.length ? Number(stays[i]) : 0 }))
  if (stays.some((s) => !STAY.test(s)) || vias.some((v) => v.stay > MAX_VIA_STAY)) return null
  const chain = [from, ...ids, to]
  if (chain.some((p, i) => i > 0 && p === chain[i - 1])) return null
  return vias
}
