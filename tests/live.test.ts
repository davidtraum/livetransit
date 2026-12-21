import { describe, expect, it } from 'vitest'
import { journeyOf, splitTail } from '../shared/journey'
import { activityState, LIVE, liveCard, liveChangesAt, liveSignature, liveWindow, onDeviceClock, type LiveInput } from '../shared/live'
import type { Journey, JourneyStop, JourneyTransitLeg, JourneyWalkLeg } from '../shared/types'
import { liveWords } from '../worker/src/notifyText'

const T = 1_800_000_000 // 2027-01-15 09:00 in Berlin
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

/** 6 min walk, Frankfurt 9:00 → Mannheim 9:40 (ICE), 3 min walk, Mannheim 9:50 → Karlsruhe 10:20 (RE), 5 min walk to an address. */
function plan(over: { ice?: Partial<JourneyTransitLeg>; re?: Partial<JourneyTransitLeg> } = {}): Journey {
  return journeyOf([
    walk(min(-6), min(0), null, 'Frankfurt Hbf'),
    ride('ice', 'ICE 593', stop('Frankfurt Hbf', min(0), { id: 'F', track: '7' }), stop('Mannheim Hbf', min(40), { id: 'M1', track: '3' }), { mode: 'longdistance', ...over.ice }),
    walk(min(40), min(43), 'Mannheim Hbf', 'Mannheim Hbf'),
    ride('re', 'RE 4 (4711)', stop('Mannheim Hbf', min(50), { id: 'M2', track: '7' }), stop('Karlsruhe Hbf', min(80), { id: 'K', track: '2' }), over.re),
    walk(min(80), min(85), 'Karlsruhe Hbf', null),
  ])
}

const GOAL = 'Karlsruhe, Kaiserstraße 1'

function input(j: Journey, now: number, over: Partial<LiveInput> = {}): LiveInput {
  const { journey, tail } = splitTail(j)
  return { key: 'k1', journey, tail, incomplete: false, toLabel: GOAL, checkedIn: null, now, ...over }
}

const words = liveWords('de', 'Europe/Berlin')
const card = (j: Journey, now: number, over: Partial<LiveInput> = {}) => liveCard(input(j, now, over), words)

describe('liveCard: when it shows', () => {
  it('from an hour before setting off until ten minutes after the arrival at the address', () => {
    expect(card(plan(), min(-67))).toBeNull()
    expect(card(plan(), min(-66))).not.toBeNull()
    expect(card(plan(), min(95))).not.toBeNull()
    expect(card(plan(), min(96))).toBeNull()
    const { journey, tail } = splitTail(plan())
    expect(liveWindow(journey, tail, false, min(-66))).toBe(true)
    expect(liveWindow(journey, tail, false, min(-67))).toBe(false)
  })

  it('keeps the journey, its key and when it ends', () => {
    expect(card(plan(), min(-30))).toMatchObject({ key: 'k1', at: min(-30), start: min(-6), end: min(85), until: min(85) + LIVE.afterSeconds })
  })
})

describe('liveCard: what to do next', () => {
  it('says when to set off, and counts down to it', () => {
    expect(card(plan(), min(-30))).toMatchObject({
      tone: 'ok',
      head: `${GOAL} · an 10:25`,
      title: 'Losgehen zu Frankfurt Hbf',
      text: 'ICE 593 um 09:00, Gleis 7',
      line: 'ICE 593',
      mode: 'longdistance',
      timer: min(-6),
    })
  })

  it('then counts down to the departure while you walk', () => {
    expect(card(plan(), min(-4))).toMatchObject({ title: 'Auf dem Weg zu Frankfurt Hbf', timer: min(0) })
  })

  it('asks to board shortly before the departure', () => {
    expect(card(plan(), min(-2))).toMatchObject({ title: 'Einsteigen in ICE 593', text: 'Abfahrt 09:00, Gleis 7', timer: min(0) })
  })

  it('without a walk: the ride and where it leaves', () => {
    const j = journeyOf(plan().legs.slice(1))
    expect(liveCard(input(j, min(-20)), words)).toMatchObject({ title: 'ICE 593 ab Frankfurt Hbf', text: 'Abfahrt 09:00, Gleis 7', timer: min(0) })
  })

  it('on board: asks whether you are in it right after the departure, unless checked in', () => {
    expect(card(plan(), min(2))).toMatchObject({ title: 'Sitzt du in ICE 593?', text: 'Checke ein · Ankunft in Mannheim Hbf um 09:40', timer: min(40) })
    expect(card(plan(), min(2), { checkedIn: 'ice' })).toMatchObject({
      title: 'Nächster Umstieg in Mannheim Hbf',
      text: 'Ankunft 09:40 · Weiter mit RE 4 um 09:50, Gleis 7',
      line: 'ICE 593',
      timer: min(40),
    })
    // later it does not ask any more
    expect(card(plan(), min(10))).toMatchObject({ title: 'Nächster Umstieg in Mannheim Hbf' })
  })

  it('changing: the next ride, then boarding it', () => {
    expect(card(plan(), min(44))).toMatchObject({ title: 'Umsteigen in Mannheim Hbf', text: 'RE 4 um 09:50, Gleis 7', line: 'RE 4', timer: min(50) })
    expect(card(plan(), min(48))).toMatchObject({ title: 'Einsteigen in RE 4', text: 'Abfahrt 09:50, Gleis 7' })
  })

  it('on the last ride: the arrival and its track', () => {
    expect(card(plan(), min(60), { checkedIn: 're' })).toMatchObject({ title: 'Ankunft in Karlsruhe Hbf', text: 'Ankunft 10:20, Gleis 2', timer: min(80) })
  })

  it('the walk to the address, then arrived', () => {
    expect(card(plan(), min(82))).toMatchObject({ title: `Zu Fuß nach ${GOAL}`, text: 'Ankunft 10:25', line: null, timer: min(85) })
    expect(card(plan(), min(90))).toMatchObject({ tone: 'done', title: `Angekommen in ${GOAL}`, text: 'Ankunft 10:25', timer: null })
  })

  it('a bare line number gets its kind of vehicle', () => {
    const j = plan({ ice: { line: '460', mode: 'bus' } })
    expect(card(j, min(-2))).toMatchObject({ title: 'Einsteigen in Bus 460', text: 'Abfahrt 09:00, Steig 7' })
  })

  it('speaks the language of the device', () => {
    expect(liveCard(input(plan(), min(2), { checkedIn: 'ice' }), liveWords('en', 'Europe/Berlin'))).toMatchObject({
      head: `${GOAL} · arr. 10:25`,
      title: 'Next change at Mannheim Hbf',
      text: 'Arrives 09:40 · Then RE 4 at 09:50, platform 7',
    })
  })
})

describe('liveCard: what goes wrong', () => {
  it('a connection that cannot be made takes the title and asks for another way', () => {
    const j = plan({ ice: { to: stop('Mannheim Hbf', min(52), { id: 'M1', scheduled: min(40) }) } })
    expect(card(j, min(10), { checkedIn: 'ice' })).toMatchObject({
      tone: 'alert',
      title: 'Anschluss in Mannheim Hbf gefährdet',
      text: 'Nächster Umstieg in Mannheim Hbf · Such dir eine Alternative',
    })
  })

  it('a ride that falls out', () => {
    const j = plan({ re: { cancelled: true } })
    expect(card(j, min(-30))).toMatchObject({ tone: 'alert', title: 'RE 4 fällt aus', text: 'Losgehen zu Frankfurt Hbf · Such dir eine Alternative' })
  })

  it('a warning goes before the details', () => {
    const j = plan({ re: { from: stop('Mannheim Hbf', min(50), { id: 'M2', track: '9', trackChanged: true }) } })
    expect(card(j, min(10), { checkedIn: 'ice' })).toMatchObject({
      tone: 'warn',
      title: 'Nächster Umstieg in Mannheim Hbf',
      text: 'RE 4 fährt in Mannheim Hbf von Gl. 9 · Ankunft 09:40 · Weiter mit RE 4 um 09:50, Gleis 9',
    })
  })

  it('the delay at the goal goes on top', () => {
    const j = plan({ re: { to: stop('Karlsruhe Hbf', min(92), { id: 'K', scheduled: min(80) }) } })
    expect(card(j, min(10), { checkedIn: 'ice' })).toMatchObject({ tone: 'warn', head: `${GOAL} · an 10:37 (+12 min)` })
    const small = plan({ re: { to: stop('Karlsruhe Hbf', min(82), { id: 'K', scheduled: min(80) }) } })
    expect(card(small, min(10), { checkedIn: 'ice' })).toMatchObject({ tone: 'ok', head: `${GOAL} · an 10:27 (+2 min)` })
  })

  it('without a way on to the goal', () => {
    const j = journeyOf(plan().legs.slice(0, 2))
    const c = liveCard({ key: 'k', journey: j, tail: null, incomplete: true, toLabel: GOAL, checkedIn: null, now: min(45) }, words)
    expect(c).toMatchObject({ tone: 'alert', head: GOAL, title: 'Keine Weiterfahrt ab Mannheim Hbf', text: 'Such dir eine Alternative' })
  })
})

describe('liveCard: the progress bar', () => {
  it('has the journey in stretches, and the changes', () => {
    const c = card(plan(), min(-30))!
    expect(c.parts).toEqual([
      { kind: 'walk', length: 360, mode: null },
      { kind: 'ride', length: 2400, mode: 'longdistance' },
      { kind: 'walk', length: 180, mode: null },
      { kind: 'wait', length: 420, mode: null },
      { kind: 'ride', length: 1800, mode: 'regional' },
      { kind: 'walk', length: 300, mode: null },
    ])
    expect(c.parts.reduce((s, p) => s + p.length, 0)).toBe(c.end - c.start)
    expect(c.marks).toEqual([46 * 60])
  })

  it('does not overlap where a ride runs late into a walk', () => {
    const j = plan({ ice: { to: stop('Mannheim Hbf', min(42), { id: 'M1', scheduled: min(40) }) } })
    const c = card(j, min(-30))!
    expect(c.parts.reduce((s, p) => s + p.length, 0)).toBe(c.end - c.start)
  })
})

describe('live helpers', () => {
  it('compares cards without the time they were worked out', () => {
    expect(liveSignature(card(plan(), min(-30))!)).toBe(liveSignature(card(plan(), min(-29))!))
    expect(liveSignature(card(plan(), min(-30))!)).not.toBe(liveSignature(card(plan(), min(-4))!))
  })

  it('moves the times to the device clock', () => {
    const c = onDeviceClock(card(plan(), min(-30))!, 30)
    expect(c).toMatchObject({ at: min(-30) - 30, timer: min(-6) - 30, start: min(-6) - 30, end: min(85) - 30, until: min(95) - 30 })
  })

  it('knows when the card changes next by itself', () => {
    const at = (now: number, over: Partial<LiveInput> = {}) => liveChangesAt(input(plan(), now, over))
    expect(at(min(-120))).toBe(min(-66))
    expect(at(min(-30))).toBe(min(-6))
    expect(at(min(-5))).toBe(min(-3))
    expect(at(min(1))).toBe(min(5))
    expect(at(min(6))).toBe(min(40))
    expect(at(min(81))).toBe(min(85))
    expect(at(min(90))).toBe(min(95))
    expect(at(min(96))).toBeNull()
  })

  it('hands the Live Activity only what it draws', () => {
    const c = card(plan(), min(-30))!
    expect(Object.keys(activityState(c)).sort()).toEqual(['at', 'end', 'head', 'line', 'mode', 'start', 'text', 'timer', 'title', 'tone'])
  })
})
