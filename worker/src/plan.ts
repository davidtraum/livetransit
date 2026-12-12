import { toModeGroup } from '../../shared/modes'
import type { Journey, JourneyLeg, JourneyPlan, JourneyStop } from '../../shared/types'
import { toEpoch, type UpPlace, type UpPlan, type UpPlanItinerary, type UpPlanLeg } from './upstream'

/** Names MOTIS gives to coordinate start/end points. */
const PLACEHOLDER_NAMES = new Set(['START', 'END'])

function placeName(p: UpPlace): string | null {
  return PLACEHOLDER_NAMES.has(p.name) ? null : p.name
}

function toJourneyStop(p: UpPlace, use: 'dep' | 'arr'): JourneyStop {
  const actual = use === 'dep' ? (p.departure ?? p.arrival) : (p.arrival ?? p.departure)
  const scheduled = use === 'dep' ? (p.scheduledDeparture ?? p.scheduledArrival) : (p.scheduledArrival ?? p.scheduledDeparture)
  const track = p.track ?? p.scheduledTrack ?? null
  return {
    name: p.name,
    time: toEpoch(actual) ?? toEpoch(scheduled),
    scheduled: toEpoch(scheduled) ?? toEpoch(actual),
    track,
    trackChanged: !!p.track && !!p.scheduledTrack && p.track !== p.scheduledTrack,
    cancelled: p.cancelled ?? false,
  }
}

/** null = a vehicle we cannot show (e.g. a ferry), so the whole connection is dropped. */
function toLeg(leg: UpPlanLeg): JourneyLeg | null {
  const group = toModeGroup(leg.mode)
  if (group && leg.tripId) {
    const from = toJourneyStop(leg.from, 'dep')
    const to = toJourneyStop(leg.to, 'arr')
    const runStart = leg.tripFrom ? toJourneyStop(leg.tripFrom, 'dep').time : null
    const runEnd = leg.tripTo ? toJourneyStop(leg.tripTo, 'arr').time : null
    return {
      kind: 'transit',
      tripId: leg.tripId,
      line: (leg.displayName || leg.routeShortName || '').trim() || '?',
      mode: group,
      headsign: leg.headsign?.trim() || null,
      operator: leg.agencyName?.trim() || null,
      realtime: leg.realTime ?? false,
      cancelled: leg.cancelled ?? false,
      from,
      to,
      intermediate: (leg.intermediateStops ?? []).map((p) => toJourneyStop(p, 'arr')),
      runStart: runStart ?? from.time,
      runEnd: runEnd ?? to.time,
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
    distance: typeof leg.distance === 'number' ? Math.round(leg.distance) : null,
  }
}

function toJourney(it: UpPlanItinerary): Journey | null {
  const legs: JourneyLeg[] = []
  for (const raw of it.legs) {
    const leg = toLeg(raw)
    if (!leg) return null
    // zero-length walks (same stop) carry no information
    if (leg.kind === 'walk' && leg.arr <= leg.dep) continue
    legs.push(leg)
  }
  const dep = toEpoch(it.startTime)
  const arr = toEpoch(it.endTime)
  if (legs.length === 0 || dep === null || arr === null) return null
  const first = it.legs[0]
  const last = it.legs[it.legs.length - 1]
  return {
    dep,
    arr,
    scheduledDep: toEpoch(first.scheduledStartTime) ?? dep,
    scheduledArr: toEpoch(last.scheduledEndTime) ?? arr,
    transfers: it.transfers,
    legs,
  }
}

export function buildJourneyPlan(plan: UpPlan): JourneyPlan {
  let journeys = plan.itineraries.map(toJourney).filter((j): j is Journey => j !== null)
  // places within walking distance: no ride at all, but the walk is still an answer
  if (journeys.length === 0) journeys = (plan.direct ?? []).map(toJourney).filter((j): j is Journey => j !== null)
  journeys.sort((a, b) => a.dep - b.dep || a.arr - b.arr)
  return {
    journeys,
    earlier: plan.previousPageCursor || null,
    later: plan.nextPageCursor || null,
  }
}
