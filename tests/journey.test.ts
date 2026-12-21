import { describe, expect, it } from 'vitest'
import type { Journey, JourneyLeg, JourneyStop, JourneyTransitLeg, JourneyWalkLeg, TripDetails, TripStop } from '../shared/types'
import {
  activeJourneyOf,
  alternativesAfter,
  applyTrip,
  bestConnection,
  checkinOutside,
  continueWith,
  joinCheckin,
  journeyCurrent,
  journeyDataTime,
  journeyGuide,
  journeyIssues,
  journeyOf,
  journeyPosition,
  journeyWithRide,
  liveJourney,
  liveTripIds,
  mergeRides,
  plannedRide,
  replanPoint,
  rideKey,
  rideOnTrip,
  sameTrack,
  sameWay,
  shiftedTail,
  splitTail,
  startMode,
  suggestedAlights,
} from '../shared/journey'

const T = 1_800_000_000
const min = (m: number) => T + m * 60

function stop(name: string, time: number, over: Partial<JourneyStop> = {}): JourneyStop {
  return { name, time, scheduled: time, track: null, trackChanged: false, cancelled: false, ...over }
}

function ride(tripId: string, line: string, from: JourneyStop, to: JourneyStop, over: Partial<JourneyTransitLeg> = {}): JourneyTransitLeg {
  return {
    kind: 'transit',
    tripId,
    line,
    mode: 'regional',
    headsign: to.name,
    operator: null,
    realtime: true,
    cancelled: false,
    from,
    to,
    intermediate: [],
    runStart: from.time,
    runEnd: to.time,
    ...over,
  }
}

function walk(dep: number, arr: number, from: string | null, to: string | null): JourneyWalkLeg {
  return { kind: 'walk', from, to, dep, arr, distance: null }
}

/** Frankfurt 0:00 → Mannheim 0:40 (ICE), change, Mannheim 0:50 → Karlsruhe 1:20 (RE), 5 min walk to an address. */
function plan(over: { ice?: Partial<JourneyTransitLeg>; re?: Partial<JourneyTransitLeg> } = {}): Journey {
  return journeyOf([
    ride('ice', 'ICE 593', stop('Frankfurt Hbf', min(0), { id: 'F', track: '7' }), stop('Mannheim Hbf', min(40), { id: 'M1', track: '3' }), over.ice),
    walk(min(40), min(43), 'Mannheim Hbf', 'Mannheim Hbf'),
    ride('re', 'RE 4', stop('Mannheim Hbf', min(50), { id: 'M2', track: '7' }), stop('Karlsruhe Hbf', min(80), { id: 'K' }), over.re),
    walk(min(80), min(85), 'Karlsruhe Hbf', null),
  ])
}

function tripStop(id: string, name: string, arr: number | null, dep: number | null, over: Partial<TripStop> = {}): TripStop {
  return { id, name, lat: 49, lon: 8, arr, dep, scheduledArr: arr, scheduledDep: dep, track: null, trackChanged: false, cancelled: false, ...over }
}

function trip(id: string, line: string, stops: TripStop[], over: Partial<TripDetails> = {}): TripDetails {
  return {
    id,
    line,
    mode: 'longdistance',
    color: null,
    textColor: null,
    headsign: stops[stops.length - 1].name,
    operator: null,
    realtime: true,
    cancelled: false,
    stops,
    segments: [],
    precision: 5,
    generatedAt: T,
    ...over,
  }
}

/** The ICE's whole run: Basel ← Frankfurt → Darmstadt → Mannheim → Karlsruhe. */
const iceTrip = (late = 0) =>
  trip('ice', 'ICE 593', [
    tripStop('B', 'Kassel', null, min(-60)),
    tripStop('F', 'Frankfurt Hbf', min(-2), min(0)),
    tripStop('D', 'Darmstadt Hbf', min(18 + late), min(19 + late), { scheduledArr: min(18), scheduledDep: min(19) }),
    tripStop('M1', 'Mannheim Hbf', min(40 + late), min(42 + late), { scheduledArr: min(40), scheduledDep: min(42), track: '3' }),
    tripStop('K', 'Karlsruhe Hbf', min(65 + late), null, { scheduledArr: min(65) }),
  ])

describe('journeyOf', () => {
  it('works out start, end and changes from the rides, walks added on', () => {
    const j = plan()
    expect(j).toMatchObject({ dep: min(0), arr: min(85), scheduledDep: min(0), scheduledArr: min(85), transfers: 1 })
  })

  it('joins consecutive rides on the same vehicle', () => {
    const legs = mergeRides([
      ride('ice', 'ICE', stop('A', min(0)), stop('B', min(10))),
      ride('ice', 'ICE', stop('B', min(11)), stop('C', min(20))),
    ])
    expect(legs).toHaveLength(1)
    expect(legs[0]).toMatchObject({ from: { name: 'A' }, to: { name: 'C' }, intermediate: [{ name: 'B' }] })
  })
})

describe('splitTail / activeJourneyOf', () => {
  it('keeps the walk to the address apart and takes the last ride’s stop as goal', () => {
    const { journey, tail } = splitTail(plan())
    expect(tail).toMatchObject({ kind: 'walk', to: null })
    expect(journey.legs).toHaveLength(3)
    expect(journey.arr).toBe(min(80))

    const a = activeJourneyOf('k', plan(), { fromLabel: 'Home', toLabel: 'Office' }, T)!
    expect(a.goal).toEqual({ name: 'Karlsruhe Hbf', id: 'K', tripId: 're', scheduled: min(80) })
    expect(a.tail?.arr).toBe(min(85))
  })

  it('moves the walk along with a late arrival', () => {
    const { journey, tail } = splitTail(plan())
    const late = { ...journey, arr: journey.arr + 600 }
    expect(shiftedTail(late, tail)).toMatchObject({ dep: min(90), arr: min(95) })
  })

  it('does not take a connection without a ride', () => {
    expect(activeJourneyOf('k', journeyOf([walk(T, T + 600, null, null)]), { fromLabel: 'a', toLabel: 'b' }, T)).toBeNull()
  })
})

describe('startMode', () => {
  const a = activeJourneyOf('k', plan(), { fromLabel: 'Home', toLabel: 'Office' }, T)!

  it('starts right away with no journey on', () => {
    expect(startMode(null, null, 'k')).toBe('start')
  })

  it('asks before replacing a journey still on its way', () => {
    expect(startMode(a, { kind: 'before', leg: 0 }, 'other')).toBe('ask')
    expect(startMode(a, { kind: 'ride', leg: 0 }, 'other')).toBe('ask')
    expect(startMode(a, { kind: 'change', leg: 2 }, 'other')).toBe('ask')
    // the way to the goal is missing: not there yet
    expect(startMode({ ...a, incomplete: true }, { kind: 'end' }, 'other')).toBe('ask')
  })

  it('replaces a journey at its goal without asking', () => {
    expect(startMode(a, { kind: 'end' }, 'other')).toBe('start')
  })

  it('opens the journey you are on instead of starting it again', () => {
    expect(startMode(a, { kind: 'ride', leg: 0 }, 'k')).toBe('open')
  })
})

describe('live data', () => {
  it('takes times, tracks and cancellations from the vehicle’s run', () => {
    const live = applyTrip(plan().legs[0] as JourneyTransitLeg, iceTrip(5))
    expect(live.to).toMatchObject({ id: 'M1', time: min(45), scheduled: min(40) })
    expect(live.intermediate.map((s) => s.name)).toEqual(['Darmstadt Hbf'])
    expect(live.runStart).toBe(min(-60))
  })

  it('finds the stops by name and planned time where ids are missing', () => {
    const leg = ride('ice', 'ICE', stop('Frankfurt Hbf', min(0)), stop('Mannheim Hbf', min(40)))
    expect(applyTrip(leg, iceTrip(3)).to.time).toBe(min(43))
  })

  it('counts a track that moved away from the planned one as changed', () => {
    const t = iceTrip()
    t.stops[3] = { ...t.stops[3], track: '9', trackChanged: undefined }
    const live = applyTrip(plan().legs[0] as JourneyTransitLeg, t)
    expect(live.to).toMatchObject({ track: '9', trackChanged: true })
  })

  it('keeps the journey’s track where the live data has none', () => {
    // the plan knows track 7 in Frankfurt (e.g. from DB), the run of the vehicle does not
    const live = applyTrip(plan({ ice: { from: stop('Frankfurt Hbf', min(0), { id: 'F', track: '7', trackChanged: true }) } }).legs[0] as JourneyTransitLeg, iceTrip())
    expect(live.from).toMatchObject({ id: 'F', track: '7', trackChanged: true })
    expect(live.to).toMatchObject({ track: '3', trackChanged: false })
  })

  it('updates the whole journey', () => {
    const j = liveJourney(plan(), { ice: iceTrip(12) })
    expect((j.legs[0] as JourneyTransitLeg).to.time).toBe(min(52))
    expect(j.arr).toBe(min(85))
  })
})

describe('journeyPosition', () => {
  const j = plan()
  it('follows the clock', () => {
    expect(journeyPosition(j, min(-5))).toEqual({ kind: 'before', leg: 0 })
    expect(journeyPosition(j, min(10))).toEqual({ kind: 'ride', leg: 0 })
    expect(journeyPosition(j, min(45))).toEqual({ kind: 'change', leg: 2 })
    expect(journeyPosition(j, min(60))).toEqual({ kind: 'ride', leg: 2 })
    expect(journeyPosition(j, min(82))).toEqual({ kind: 'end' })
  })

  it('believes a check-in on one of its vehicles', () => {
    expect(journeyPosition(j, min(45), 'ice')).toEqual({ kind: 'ride', leg: 0 })
  })

  it('does not put you on a ride that cannot be boarded, whatever the clock says', () => {
    const skips = plan({ re: { from: stop('Mannheim Hbf', min(50), { cancelled: true }) } })
    expect(journeyPosition(skips, min(60))).toEqual({ kind: 'change', leg: 2 })
    expect(journeyPosition(plan({ re: { cancelled: true } }), min(60))).toEqual({ kind: 'change', leg: 2 })
    expect(journeyPosition(plan({ ice: { from: stop('Frankfurt Hbf', min(0), { cancelled: true }) } }), min(10))).toEqual({ kind: 'before', leg: 0 })
    // checked in to it: on it after all
    expect(journeyPosition(skips, min(60), 're')).toEqual({ kind: 'ride', leg: 2 })
    // once it would have arrived, the clock goes on
    expect(journeyPosition(skips, min(82))).toEqual({ kind: 'end' })
  })
})

describe('journeyIssues', () => {
  it('is quiet when all goes to plan', () => {
    expect(journeyIssues(plan(), min(-5))).toEqual([])
  })

  it('finds a connection that cannot be made, problems first', () => {
    const j = plan({ ice: { to: stop('Mannheim Hbf', min(50), { scheduled: min(40), id: 'M1' }) }, re: { from: stop('Mannheim Hbf', min(50), { trackChanged: true, track: '9' }) } })
    const issues = journeyIssues(j, min(10))
    expect(issues.map((i) => [i.kind, i.severity, i.place])).toEqual([
      ['missed', 'problem', 'Mannheim Hbf'],
      ['track', 'warning', 'Mannheim Hbf'],
    ])
  })

  it('calls a change tight, not lost, while there is still time left, even if the way takes longer', () => {
    const j = plan({ ice: { to: stop('Mannheim Hbf', min(49), { scheduled: min(40), id: 'M1' }) } })
    expect(journeyIssues(j, min(10))).toMatchObject([{ kind: 'tight', severity: 'warning', minutes: 0 }])
  })

  it('warns when a change gets tight', () => {
    const j = plan({ ice: { to: stop('Mannheim Hbf', min(46), { scheduled: min(40) }) } })
    expect(journeyIssues(j, min(10))).toMatchObject([{ kind: 'tight', minutes: 1 }])
  })

  it('reports cancelled rides and stops, and a late arrival', () => {
    expect(journeyIssues(plan({ re: { cancelled: true } }), min(10))).toMatchObject([{ kind: 'cancelled', line: 'RE 4' }])
    expect(journeyIssues(plan({ re: { to: stop('Karlsruhe Hbf', min(80), { cancelled: true }) } }), min(10))).toMatchObject([
      { kind: 'skipped', place: 'Karlsruhe Hbf' },
    ])
    expect(journeyIssues(plan({ re: { to: stop('Karlsruhe Hbf', min(92), { scheduled: min(80) }) } }), min(10))).toMatchObject([
      { kind: 'late', minutes: 12, severity: 'warning' },
    ])
  })

  it('keeps a ride that does not stop where it is boarded a problem after its time there', () => {
    const j = plan({ re: { from: stop('Mannheim Hbf', min(50), { cancelled: true }) } })
    expect(journeyIssues(j, min(45))).toMatchObject([{ kind: 'skipped', place: 'Mannheim Hbf', line: 'RE 4' }])
    expect(journeyIssues(j, min(60))).toMatchObject([{ kind: 'skipped', place: 'Mannheim Hbf', line: 'RE 4' }])
    // checked in: still a problem until it leaves, then you are on it after all
    expect(journeyIssues(j, min(45), false, 're')).toMatchObject([{ kind: 'skipped', place: 'Mannheim Hbf' }])
    expect(journeyIssues(j, min(60), false, 're')).toEqual([])
  })

  it('leaves what lies behind alone', () => {
    const j = plan({ ice: { to: stop('Mannheim Hbf', min(49), { scheduled: min(40) }) } })
    expect(journeyIssues(j, min(55))).toEqual([])
  })

  it('reports a missing way on', () => {
    expect(journeyIssues(plan(), min(10), true)).toMatchObject([{ kind: 'gap', place: 'Karlsruhe Hbf' }])
  })
})

describe('replanPoint', () => {
  it('plans from the next stop of the vehicle you are on, keeping the ride so far', () => {
    const j = plan()
    const p = replanPoint(j, { kind: 'ride', leg: 0 }, { ice: iceTrip() }, min(10))!
    expect(p).toMatchObject({ param: 'D', name: 'Darmstadt Hbf', time: min(18) })
    expect(p.keep).toHaveLength(1)
    expect(p.keep[0]).toMatchObject({ tripId: 'ice', from: { name: 'Frankfurt Hbf' }, to: { name: 'Darmstadt Hbf' } })
  })

  it('plans from where the last ride ended while changing', () => {
    const p = replanPoint(plan(), { kind: 'change', leg: 2 }, {}, min(45))!
    expect(p).toMatchObject({ param: 'M1', name: 'Mannheim Hbf', time: min(45) })
    expect(p.keep.map((l) => l.kind)).toEqual(['transit'])
  })

  it('plans from a change ahead (its own button) while still on the ride before, keeping that ride whole', () => {
    const p = replanPoint(plan(), { kind: 'change', leg: 2 }, { ice: iceTrip() }, min(10))!
    expect(p).toMatchObject({ param: 'M1', name: 'Mannheim Hbf', time: min(40) })
    expect(p.keep).toHaveLength(1)
    expect(p.keep[0]).toMatchObject({ tripId: 'ice', from: { name: 'Frankfurt Hbf' }, to: { name: 'Mannheim Hbf' } })
  })

  it('plans from the first stop a little before the start', () => {
    const p = replanPoint(plan(), { kind: 'before', leg: 0 }, {}, min(-60))!
    expect(p).toMatchObject({ param: 'F', time: min(-10), keep: [] })
  })

  it('has nothing to plan at the end, unless the way on is missing', () => {
    expect(replanPoint(plan(), { kind: 'end' }, {}, min(90))).toBeNull()
    const p = replanPoint(plan(), { kind: 'end' }, {}, min(90), true)!
    expect(p).toMatchObject({ param: 'K', name: 'Karlsruhe Hbf', time: min(90) })
    expect(rideKey(p.keep)).toBe('ice,re')
  })

  it('stays on the vehicle when the new plan does', () => {
    const p = replanPoint(plan(), { kind: 'ride', leg: 0 }, { ice: iceTrip() }, min(10))!
    const rest = journeyOf([ride('ice', 'ICE 593', stop('Darmstadt Hbf', min(19), { id: 'D' }), stop('Karlsruhe Hbf', min(65), { id: 'K' }))])
    const j = continueWith(p, rest)
    expect(j.legs).toHaveLength(1)
    expect(j.legs[0]).toMatchObject({ from: { name: 'Frankfurt Hbf' }, to: { name: 'Karlsruhe Hbf' } })
    expect(j.arr).toBe(min(65))
  })
})

describe('checking in to another vehicle', () => {
  it('knows the rides the journey plans', () => {
    expect(plannedRide(plan(), 'ice', { name: 'Mannheim Hbf' })).toBe(true)
    expect(plannedRide(plan(), 'ice', { id: 'K', name: 'Karlsruhe Hbf' })).toBe(false)
    expect(plannedRide(plan(), 'other', { name: 'Mannheim Hbf' })).toBe(false)
  })

  it('keeps what is done and goes on with the new ride', () => {
    const t = trip('ic', 'IC 2', [
      tripStop('M3', 'Mannheim Hbf', min(44), min(46)),
      tripStop('H', 'Heidelberg Hbf', min(58), min(59)),
      tripStop('K', 'Karlsruhe Hbf', min(75), null),
    ])
    const r = rideOnTrip(t, 0, 2)
    const j = journeyWithRide(plan(), r, min(45))
    expect(j.legs.map((l) => (l.kind === 'transit' ? l.tripId : 'walk'))).toEqual(['ice', 'ic'])
    expect(j.arr).toBe(min(75))
    expect((j.legs[1] as JourneyTransitLeg).intermediate.map((s) => s.name)).toEqual(['Heidelberg Hbf'])
  })

  it('counts the ride to where the new one is boarded as done, even ahead of its time', () => {
    const t = trip('ic', 'IC 2', [tripStop('M3', 'Mannheim Hbf', null, min(32)), tripStop('K', 'Karlsruhe Hbf', min(55), null)])
    const j = journeyWithRide(plan(), rideOnTrip(t, 0, 1), min(5))
    expect(rideKey(j.legs)).toBe('ice,ic')
    expect(j.legs[0]).toMatchObject({ to: { name: 'Mannheim Hbf' } })
  })

  it('cuts a ride you left early where you boarded the new one', () => {
    const ice = plan().legs[0] as JourneyTransitLeg
    const j0 = journeyOf([{ ...ice, intermediate: [stop('Darmstadt Hbf', min(18)), stop('Weinheim', min(30))] }, ...plan().legs.slice(1)])
    const t = trip('s', 'S6', [tripStop('W2', 'Weinheim', null, min(33)), tripStop('K', 'Karlsruhe Hbf', min(70), null)])
    const j = journeyWithRide(j0, rideOnTrip(t, 0, 1), min(32))
    expect(rideKey(j.legs)).toBe('ice,s')
    expect(j.legs[0]).toMatchObject({ to: { name: 'Weinheim' }, intermediate: [{ name: 'Darmstadt Hbf' }] })
  })

  it('drops a ride that is not over yet when you board something else', () => {
    const t = trip('bus', '42', [tripStop('X', 'Somewhere', min(5), min(5)), tripStop('K', 'Karlsruhe Hbf', min(70), null)])
    const j = journeyWithRide(plan(), rideOnTrip(t, 0, 1), min(5))
    expect(rideKey(j.legs)).toBe('bus')
  })

  it('suggests where to get off', () => {
    const j = plan()
    const goal = { name: 'Karlsruhe Hbf', id: 'K', tripId: 're', scheduled: min(80) }
    const t = iceTrip()
    const options = t.stops.map((s, index) => ({ stop: s, index })).slice(2)
    // on a vehicle of the journey: where it plans to get off
    expect(suggestedAlights(j, goal, 'ice', options, min(10))).toEqual([3])
    // on another one: where the journey can be joined again, or its goal
    expect(suggestedAlights(j, goal, 'other', options, min(10))).toEqual([3, 4])
  })
})

describe('starting a journey while checked in', () => {
  const kind = (l: JourneyLeg) => (l.kind === 'transit' ? l.tripId : 'walk')

  it('asks only for a connection that does not take the vehicle and starts soon', () => {
    expect(checkinOutside(plan(), 'other', T)).toBe(true)
    expect(checkinOutside(plan(), 'ice', T)).toBe(false)
    expect(checkinOutside(plan(), null, T)).toBe(false)
    // far ahead: the check-in has nothing to do with it
    expect(checkinOutside(plan(), 'other', min(-121))).toBe(false)
    expect(checkinOutside(plan(), 'other', min(-119))).toBe(true)
  })

  it('rides the vehicle to where the connection is boarded', () => {
    const t = trip('rb', 'RB 15', [
      tripStop('W', 'Wiesbaden Hbf', null, min(-40)),
      tripStop('F9', 'Frankfurt Hbf', min(-8), null),
    ])
    const r = joinCheckin(plan(), t, 0, 1, min(-30))!
    expect(r.alight).toBe(1)
    expect(r.journey.legs.map(kind)).toEqual(['rb', 'ice', 'walk', 're', 'walk'])
    expect(r.journey.legs[0]).toMatchObject({ from: { name: 'Wiesbaden Hbf' }, to: { name: 'Frankfurt Hbf' } })
  })

  it('gets off earlier than checked in where the connection is boarded', () => {
    const t = trip('rb', 'RB 15', [
      tripStop('W', 'Wiesbaden Hbf', null, min(-40)),
      tripStop('F9', 'Frankfurt Hbf', min(-8), min(-6)),
      tripStop('H', 'Hanau Hbf', min(15), null),
    ])
    const r = joinCheckin(plan(), t, 0, 2, min(-30))!
    expect(r.alight).toBe(1)
    expect(r.journey.legs.map(kind)).toEqual(['rb', 'ice', 'walk', 're', 'walk'])
  })

  it('boards a ride of the connection where it passes through', () => {
    const ice = plan().legs[0] as JourneyTransitLeg
    const j = journeyOf([{ ...ice, intermediate: [stop('Darmstadt Hbf', min(18))] }, ...plan().legs.slice(1)])
    const t = trip('s', 'S3', [tripStop('L', 'Langen', null, min(0)), tripStop('D2', 'Darmstadt Hbf', min(12), null)])
    const r = joinCheckin(j, t, 0, 1, min(1))!
    expect(r.alight).toBe(1)
    expect(r.journey.legs.map(kind)).toEqual(['s', 'ice', 'walk', 're', 'walk'])
    expect(r.journey.legs[1]).toMatchObject({ from: { name: 'Darmstadt Hbf' }, to: { name: 'Mannheim Hbf' }, intermediate: [] })
  })

  it('takes over the walk after a ride that ends where the vehicle gets off', () => {
    const t = trip('ic', 'IC 2', [tripStop('H', 'Heidelberg Hbf', null, min(25)), tripStop('M3', 'Mannheim Hbf', min(41), null)])
    const r = joinCheckin(plan(), t, 0, 1, min(30))!
    expect(r.journey.legs.map(kind)).toEqual(['ic', 'walk', 're', 'walk'])
    expect(r.journey.arr).toBe(min(85))
  })

  it('reaches the goal of the connection on board', () => {
    const t = trip('ic', 'IC 2', [tripStop('M3', 'Mannheim Hbf', null, min(30)), tripStop('K2', 'Karlsruhe Hbf', min(60), null)])
    const r = joinCheckin(plan(), t, 0, 1, min(35))!
    expect(r.journey.legs.map(kind)).toEqual(['ic', 'walk'])
    expect(r.alight).toBe(1)
  })

  it('does not meet the connection too late or at stops behind the vehicle', () => {
    const late = trip('rb', 'RB 15', [tripStop('W', 'Wiesbaden Hbf', null, min(-40)), tripStop('F9', 'Frankfurt Hbf', min(2), null)])
    expect(joinCheckin(plan(), late, 0, 1, min(-30))).toBeNull()
    const passed = trip('rb', 'RB 15', [
      tripStop('W', 'Wiesbaden Hbf', null, min(-40)),
      tripStop('F9', 'Frankfurt Hbf', min(-8), min(-6)),
      tripStop('H', 'Hanau Hbf', min(15), null),
    ])
    expect(joinCheckin(plan(), passed, 0, 2, min(-3))).toBeNull()
    // not beyond where the check-in gets off
    const beyond = trip('rb', 'RB 15', [
      tripStop('W', 'Wiesbaden Hbf', null, min(-40)),
      tripStop('X', 'Offenbach Hbf', min(-20), min(-19)),
      tripStop('F9', 'Frankfurt Hbf', min(-8), null),
    ])
    expect(joinCheckin(plan(), beyond, 0, 1, min(-30))).toBeNull()
  })
})

describe('sameTrack', () => {
  const into = (track: string | null, over: Partial<JourneyStop> = {}) => ride('a', 'RE 1', stop('A', min(0)), stop('Mannheim Hbf', min(40), { id: 'M1', track, ...over }))
  const out = (track: string | null, over: Partial<JourneyStop> = {}, leg: Partial<JourneyTransitLeg> = {}) =>
    ride('b', 'RE 2', stop('Mannheim Hbf', min(50), { id: 'M2', track, ...over }), stop('B', min(80)), leg)

  it('is the same track at the same station, whatever the stop ids', () => {
    expect(sameTrack(into('1'), out('1'))).toBe(true)
    expect(sameTrack(into('4a'), out(' 4A'))).toBe(true)
  })

  it('is not with another track, an unknown one or at another station', () => {
    expect(sameTrack(into('1'), out('2'))).toBe(false)
    expect(sameTrack(into(null), out('1'))).toBe(false)
    expect(sameTrack(into('1'), out(null))).toBe(false)
    expect(sameTrack(into('1'), out('1', { name: 'Mannheim ARENA/Maimarkt', id: 'X' }))).toBe(false)
  })

  it("does not take a train's track for a bus's bay", () => {
    expect(sameTrack(into('1'), out('1', {}, { mode: 'bus' }))).toBe(false)
    expect(sameTrack(into('1'), out('1', {}, { mode: 'suburban' }))).toBe(true)
  })
})

describe('sameWay', () => {
  it('needs the same vehicles, left at the same stops', () => {
    const j = plan()
    expect(sameWay(j.legs, plan().legs)).toBe(true)
    const further = plan({ re: { to: stop('Offenburg', min(110)) } })
    expect(sameWay(j.legs, further.legs)).toBe(false)
    expect(sameWay(j.legs, j.legs.slice(0, 1))).toBe(false)
  })
})

describe('bestConnection', () => {
  const at = (dep: number, arr: number, transfers = 0): Journey => ({
    dep,
    arr,
    scheduledDep: dep,
    scheduledArr: arr,
    transfers,
    legs: [ride('x', 'X', stop('A', dep), stop('B', arr))] as JourneyLeg[],
  })

  it('takes the earliest arrival, then the fewest changes', () => {
    expect(bestConnection([at(min(10), min(60)), at(min(5), min(50), 2), at(min(8), min(50), 1)], min(0))).toMatchObject({ dep: min(8) })
  })

  it('skips what leaves before you are there', () => {
    expect(bestConnection([at(min(-10), min(20)), at(min(10), min(60))], min(0))).toMatchObject({ dep: min(10) })
  })
})

describe('journeyDataTime', () => {
  const reTrip = (generatedAt: number) =>
    trip('re', 'RE 4', [tripStop('M2', 'Mannheim Hbf', null, min(50)), tripStop('K', 'Karlsruhe Hbf', min(80), null)], { generatedAt })

  it('loads the rides that have not long arrived', () => {
    expect(liveTripIds(plan(), min(0))).toEqual(['ice', 're'])
    expect(liveTripIds(plan(), min(45))).toEqual(['ice', 're'])
    expect(liveTripIds(plan(), min(55))).toEqual(['re'])
    expect(liveTripIds(plan(), min(95))).toEqual([])
  })

  it('is unknown before any live data came', () => {
    expect(journeyDataTime(plan(), {}, min(0))).toBeNull()
  })

  it('goes by the oldest answer still loaded', () => {
    const trips = { ice: iceTrip(), re: reTrip(T + 31) }
    expect(journeyDataTime(liveJourney(plan(), trips), trips, min(0))).toBe(T)
  })

  it('leaves out rides that are over', () => {
    const trips = { ice: iceTrip(), re: reTrip(T + 31) }
    expect(journeyDataTime(liveJourney(plan(), trips), trips, min(60))).toBe(T + 31)
  })

  it('skips vehicles not loaded yet', () => {
    const trips = { re: reTrip(T + 7) }
    expect(journeyDataTime(liveJourney(plan(), trips), trips, min(0))).toBe(T + 7)
  })

  it('takes the newest answer once every ride is over', () => {
    const trips = { ice: iceTrip(), re: reTrip(T + 31) }
    expect(journeyDataTime(liveJourney(plan(), trips), trips, min(120))).toBe(T + 31)
  })
})

describe('journeyCurrent', () => {
  it('only counts a journey that is close or under way', () => {
    const a = activeJourneyOf('k', plan(), { fromLabel: 'a', toLabel: 'b' }, T)!
    expect(journeyCurrent(a, min(-3 * 60))).toBe(false)
    expect(journeyCurrent(a, min(-60))).toBe(true)
    expect(journeyCurrent(a, min(100))).toBe(true)
    expect(journeyCurrent(a, min(200))).toBe(false)
  })
})

describe('journeyGuide', () => {
  const j = plan()
  const tail = walk(min(80), min(85), 'Karlsruhe Hbf', null)

  it('says when to set off before the start, walks included', () => {
    expect(journeyGuide(j, { kind: 'before', leg: 0 }, min(-60), null)).toEqual({
      kind: 'start', ride: 0, leaveIn: 3600, departsIn: 3600, setOff: false, boarding: false,
    })
    const withWalk = journeyOf([walk(min(-10), min(0), null, 'Frankfurt Hbf'), ...j.legs])
    expect(journeyGuide(withWalk, { kind: 'before', leg: 1 }, min(-25), null)).toMatchObject({ leaveIn: 15 * 60, departsIn: 25 * 60, setOff: true })
  })

  it('offers the check-in shortly before a ride leaves, but not when checked in to it', () => {
    expect(journeyGuide(j, { kind: 'before', leg: 0 }, min(-2), null)).toMatchObject({ boarding: true })
    expect(journeyGuide(j, { kind: 'before', leg: 0 }, min(-2), 'ice')).toMatchObject({ boarding: false })
    expect(journeyGuide(j, { kind: 'change', leg: 2 }, min(45), null)).toEqual({ kind: 'change', ride: 2, at: 'Mannheim Hbf', departsIn: 300, boarding: false })
  })

  it('tells the next change on board, or the arrival on the last ride', () => {
    expect(journeyGuide(j, { kind: 'ride', leg: 0 }, min(30), 'ice')).toEqual({ kind: 'onboard', ride: 0, checkedIn: true, next: 2, at: 'Mannheim Hbf', in: 600 })
    expect(journeyGuide(j, { kind: 'ride', leg: 2 }, min(70), null)).toEqual({ kind: 'onboard', ride: 2, checkedIn: false, next: null, at: 'Karlsruhe Hbf', in: 600 })
  })

  it('leaves the walk to the address, then nothing', () => {
    expect(journeyGuide(j, { kind: 'end' }, min(82), null, tail)).toEqual({ kind: 'walk', in: 180 })
    expect(journeyGuide(j, { kind: 'end' }, min(86), null, tail)).toBeNull()
    expect(journeyGuide(j, { kind: 'end' }, min(82), null)).toBeNull()
  })
})

describe('alternativesAfter', () => {
  const j = plan()

  it('comes after the ride you are on, or the one you take next', () => {
    expect(alternativesAfter(j, { kind: 'before', leg: 0 }, null)).toBe(0)
    expect(alternativesAfter(j, { kind: 'ride', leg: 0 }, 'ice')).toBe(0)
    expect(alternativesAfter(j, { kind: 'change', leg: 2 }, null)).toBe(2)
    expect(alternativesAfter(j, { kind: 'ride', leg: 2 }, null)).toBe(2)
  })

  it('is gone checked in to the last ride to the goal, at the end and with the way on missing', () => {
    expect(alternativesAfter(j, { kind: 'ride', leg: 2 }, 're')).toBeNull()
    expect(alternativesAfter(j, { kind: 'before', leg: 0 }, 're')).toBeNull()
    expect(alternativesAfter(j, { kind: 'end' }, null)).toBeNull()
    expect(alternativesAfter(j, { kind: 'ride', leg: 0 }, 'ice', true)).toBeNull()
  })
})
