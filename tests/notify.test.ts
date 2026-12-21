import { describe, expect, it } from 'vitest'
import { journeyOf, splitTail } from '../shared/journey'
import {
  alertWhileLive,
  cleanWatchSync,
  dueNotes,
  emptyMemory,
  freshNotes,
  journeyOver,
  nextCheck,
  noteKey,
  noteTopic,
  NOTIFY,
  remember,
  ridesToLoad,
  type Note,
  type WatchView,
} from '../shared/notify'
import type { Journey, JourneyStop, JourneyTransitLeg, JourneyWalkLeg } from '../shared/types'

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

/** 6 min walk, Frankfurt 0:00 → Mannheim 0:40 (ICE), 3 min walk, Mannheim 0:50 → Karlsruhe 1:20 (RE), 5 min walk to an address. */
function plan(over: { ice?: Partial<JourneyTransitLeg>; re?: Partial<JourneyTransitLeg> } = {}): Journey {
  return journeyOf([
    walk(min(-6), min(0), null, 'Frankfurt Hbf'),
    ride('ice', 'ICE 593', stop('Frankfurt Hbf', min(0), { id: 'F', track: '7' }), stop('Mannheim Hbf', min(40), { id: 'M1', track: '3' }), over.ice),
    walk(min(40), min(43), 'Mannheim Hbf', 'Mannheim Hbf'),
    ride('re', 'RE 4', stop('Mannheim Hbf', min(50), { id: 'M2', track: '7' }), stop('Karlsruhe Hbf', min(80), { id: 'K' }), over.re),
    walk(min(80), min(85), 'Karlsruhe Hbf', null),
  ])
}

function view(j: Journey, now: number, over: Partial<WatchView> = {}): WatchView {
  const { journey, tail } = splitTail(j)
  return { journey, tail, incomplete: false, checkin: null, now, ...over }
}

const kinds = (notes: Note[]) => notes.map((n) => n.kind)
/** What is due and worth a word to a device that has not been told anything yet. */
const fresh = (v: WatchView) => freshNotes(dueNotes(v), emptyMemory())

describe('reminders', () => {
  it('says when to set off: ten minutes before leaving, the walk included', () => {
    expect(kinds(fresh(view(plan(), min(-17))))).toEqual([])
    const [n] = fresh(view(plan(), min(-16)))
    expect(n).toMatchObject({ kind: 'setOff', tripId: 'ice', line: 'ICE 593', stop: 'Frankfurt Hbf', track: '7', walk: true, leaveAt: min(-6), time: min(0) })
  })

  it('keeps saying it until the first ride leaves, unless you are on board', () => {
    expect(kinds(fresh(view(plan(), min(-1))))).toEqual(['setOff'])
    // then it is time to check in
    expect(kinds(fresh(view(plan(), min(0))))).toEqual(['board'])
    const checkin = { tripId: 'ice', line: 'ICE 593', alightName: 'Mannheim Hbf', startedAt: min(-3), deadline: min(60) }
    expect(kinds(fresh(view(plan(), min(-2), { checkin })))).toEqual([])
  })

  it('announces the change four minutes before the arrival, with the ride after it', () => {
    expect(kinds(fresh(view(plan(), min(35))))).toEqual([])
    const [n] = fresh(view(plan(), min(36)))
    expect(n).toEqual({ kind: 'change', tripId: 'ice', at: 'Mannheim Hbf', arrives: min(40), line: 'RE 4', time: min(50), track: '7', rail: true, spare: 7 * 60 })
    // still sent when the server looks a little late
    expect(kinds(fresh(view(plan(), min(40.9))))).toEqual(['change'])
    expect(kinds(fresh(view(plan(), min(41))))).toEqual([])
  })

  it('announces the arrival at the goal, but not where the way on is missing', () => {
    const [n] = fresh(view(plan(), min(77)))
    expect(n).toEqual({ kind: 'arrive', tripId: 're', at: 'Karlsruhe Hbf', arrives: min(80) })
    expect(kinds(fresh(view(plan(), min(77), { incomplete: true })))).toEqual(['issue'])
  })

  it('goes by the live times', () => {
    const late = plan({ ice: { to: stop('Mannheim Hbf', min(46), { scheduled: min(40), id: 'M1', track: '3' }) } })
    expect(kinds(fresh(view(late, min(36))))).toEqual(['issue'])
    const notes = fresh(view(late, min(42)))
    const change = notes.find((n) => n.kind === 'change')
    expect(change).toMatchObject({ arrives: min(46), spare: 60 })
    expect(notes.find((n) => n.kind === 'issue')).toMatchObject({ issue: 'tight', place: 'Mannheim Hbf', line: 'RE 4' })
  })

  it('does not remind of a ride that falls out', () => {
    const j = plan({ ice: { cancelled: true } })
    expect(fresh(view(j, min(-10))).map(noteKey)).toEqual(['issue|cancelled|ice||'])
  })
})

describe('check in now', () => {
  it('says so when each ride leaves, for five minutes', () => {
    expect(kinds(fresh(view(plan(), min(-0.5))))).toEqual(['setOff'])
    const [n] = fresh(view(plan(), min(0)))
    expect(n).toEqual({ kind: 'board', tripId: 'ice', line: 'ICE 593', mode: 'regional', stop: 'Frankfurt Hbf', time: min(0) })
    expect(noteTopic(n)).toBe('checkin')
    expect(kinds(fresh(view(plan(), min(4.9))))).toEqual(['board'])
    expect(kinds(fresh(view(plan(), min(5))))).toEqual([])
    // after the change, for the next ride
    expect(fresh(view(plan(), min(50))).map(noteKey)).toEqual(['board|re'])
  })

  it('goes by the live departure, and not for a ride you are in or that falls out', () => {
    const late = plan({ re: { from: stop('Mannheim Hbf', min(53), { scheduled: min(50), id: 'M2', track: '7' }) } })
    expect(kinds(fresh(view(late, min(51))))).toEqual([])
    expect(kinds(fresh(view(late, min(53))))).toEqual(['board'])
    const checkin = { tripId: 're', line: 'RE 4', alightName: 'Karlsruhe Hbf', startedAt: min(49), deadline: min(100) }
    expect(kinds(fresh(view(late, min(53), { checkin })))).toEqual([])
    expect(kinds(fresh(view(plan({ re: { cancelled: true } }), min(50))))).toEqual(['issue'])
  })

  it('is looked at in time', () => {
    const memory = remember(emptyMemory(), dueNotes(view(plan(), min(36))))
    expect(nextCheck(view(plan(), min(49.5)), memory)).toBe(min(50))
  })
})

describe('changes', () => {
  it('tells problems with the trip they concern', () => {
    const j = plan({ re: { from: stop('Mannheim Hbf', min(50), { id: 'M2', track: '9', trackChanged: true }) } })
    const [n] = fresh(view(j, min(10)))
    expect(n).toEqual({ kind: 'issue', issue: 'track', tripId: 're', line: 'RE 4', place: 'Mannheim Hbf', track: '9', rail: true, minutes: null, time: min(50) })
    expect(noteTopic(n)).toBe('changes')
  })

  it('a new track is a new notification', () => {
    const at = (track: string) => plan({ re: { from: stop('Mannheim Hbf', min(50), { id: 'M2', track, trackChanged: true }) } })
    const memory = remember(emptyMemory(), dueNotes(view(at('9'), min(10))))
    expect(freshNotes(dueNotes(view(at('9'), min(11))), memory)).toEqual([])
    expect(kinds(freshNotes(dueNotes(view(at('10'), min(12))), memory))).toEqual(['issue'])
  })

  it('tells the delay at the goal in steps of five minutes, up and down', () => {
    const late = (m: number) => plan({ re: { to: stop('Karlsruhe Hbf', min(80 + m), { scheduled: min(80), id: 'K' }) } })
    const step = (m: number, memory = emptyMemory()) => freshNotes(dueNotes(view(late(m), min(10))), memory)
    expect(step(4)).toEqual([])
    expect(step(5)).toEqual([{ kind: 'delay', minutes: 5, time: min(85), place: 'Karlsruhe Hbf' }])
    let memory = remember(emptyMemory(), step(6))
    expect(memory.late).toBe(6)
    expect(step(10, memory)).toEqual([])
    expect(kinds(step(11, memory))).toEqual(['delay'])
    memory = remember(memory, step(11, memory))
    // back on time
    expect(step(3, memory)).toEqual([{ kind: 'delay', minutes: 3, time: min(83), place: 'Karlsruhe Hbf' }])
  })

  it('takes what the app shows as seen', () => {
    const j = plan({ ice: { cancelled: true } })
    const seen = remember(emptyMemory(), dueNotes(view(j, min(-20))))
    expect(freshNotes(dueNotes(view(j, min(-10))), seen)).toEqual([])
  })
})

describe('check-in', () => {
  const checkin = { tripId: 'ice', line: 'ICE 593', alightName: 'Mannheim Hbf', startedAt: min(-2), deadline: min(60) }

  it('ends when its time is up, as the app would end it', () => {
    expect(kinds(fresh(view(plan(), min(59), { checkin })))).toEqual([])
    const notes = dueNotes({ journey: null, tail: null, incomplete: false, checkin, now: min(60) })
    expect(notes).toEqual([{ kind: 'checkinEnd', tripId: 'ice', startedAt: min(-2), line: 'ICE 593', stop: 'Mannheim Hbf', reason: 'timeout' }])
    expect(noteTopic(notes[0])).toBe('checkin')
  })
})

describe('nextCheck', () => {
  it('looks again at the next reminder, or polls the live data', () => {
    // far ahead: every half hour, but in time for the two hours before
    expect(nextCheck(view(plan(), min(-300)), emptyMemory())).toBe(min(-270))
    expect(nextCheck(view(plan(), min(-130)), emptyMemory())).toBe(min(-126))
    // close: every minute, or the reminder if sooner
    expect(nextCheck(view(plan(), min(-30)), emptyMemory())).toBe(min(-29))
    expect(nextCheck(view(plan(), min(-16.5)), emptyMemory())).toBe(min(-16))
  })

  it('skips reminders already sent and stops after the journey', () => {
    const memory = remember(emptyMemory(), dueNotes(view(plan(), min(36))))
    expect(nextCheck(view(plan(), min(35.5)), memory)).toBe(min(36.5))
    expect(journeyOver(view(plan(), 0).journey!, view(plan(), 0).tail, min(95))).toBe(false)
    expect(journeyOver(view(plan(), 0).journey!, view(plan(), 0).tail, min(96))).toBe(true)
    expect(nextCheck(view(plan(), min(96)), emptyMemory())).toBeNull()
  })

  it('wakes for the end of a check-in', () => {
    const checkin = { tripId: 'x', line: 'S 1', alightName: 'A', startedAt: min(0), deadline: min(30) }
    expect(nextCheck({ journey: null, tail: null, incomplete: false, checkin, now: min(10) }, emptyMemory())).toBe(min(30))
  })
})

describe('ridesToLoad', () => {
  it('loads the rides not arrived yet', () => {
    expect(ridesToLoad(plan(), min(30))).toEqual(['ice', 're'])
    expect(ridesToLoad(plan(), min(71))).toEqual(['re'])
  })
})

describe('memory', () => {
  it('keeps at most so many keys', () => {
    let memory = emptyMemory()
    for (let i = 0; i < NOTIFY.maxKeys + 20; i++) memory = remember(memory, [{ kind: 'arrive', tripId: `t${i}`, at: 'A', arrives: 0 }])
    expect(memory.keys.length).toBe(NOTIFY.maxKeys)
    expect(memory.keys.at(-1)).toBe(`arrive|t${NOTIFY.maxKeys + 19}`)
  })
})

describe('alertWhileLive', () => {
  const issue = (kind: 'cancelled' | 'skipped' | 'missed' | 'tight' | 'track' | 'gap'): Note => ({
    kind: 'issue',
    issue: kind,
    tripId: 'x',
    line: 'RE 4',
    place: 'Mannheim',
    track: null,
    rail: true,
    minutes: null,
    time: min(0),
  })

  it('lets through only what breaks the journey, and what is not about it', () => {
    expect(['cancelled', 'skipped', 'missed', 'gap'].map((k) => alertWhileLive(issue(k as never)))).toEqual([true, true, true, true])
    expect(alertWhileLive(issue('tight'))).toBe(false)
    expect(alertWhileLive(issue('track'))).toBe(false)
    expect(alertWhileLive({ kind: 'delay', minutes: 12, time: min(80), place: 'K' })).toBe(false)
    expect(alertWhileLive({ kind: 'arrive', tripId: 'x', at: 'K', arrives: min(80) })).toBe(false)
    expect(alertWhileLive({ kind: 'board', tripId: 'x', line: 'RE 4', mode: 'regional', stop: 'M', time: min(0) })).toBe(false)
    expect(alertWhileLive({ kind: 'chat', tripId: 'x', line: 'RE 4', name: 'A', text: 'B' })).toBe(true)
    expect(alertWhileLive({ kind: 'checkinEnd', tripId: 'x', startedAt: 0, line: 'RE 4', stop: 'K', reason: 'timeout' })).toBe(true)
  })
})

describe('cleanWatchSync', () => {
  const base = {
    device: 'abcdef12-3456',
    fid: 'cR_9dXeY0kZ3eW8xL1aB2c',
    platform: 'android',
    locale: 'pl',
    timeZone: 'Europe/Warsaw',
    topics: { chat: false },
  }

  it('takes a valid body, everything optional filled in', () => {
    const s = cleanWatchSync({ ...base, journey: { key: 'k', toLabel: 'Karlsruhe', journey: plan(), tail: null }, seen: { keys: ['a'], late: 6.4 } })
    expect(s).toMatchObject({ device: base.device, platform: 'android', locale: 'pl', timeZone: 'Europe/Warsaw', checkin: null, ended: null })
    expect(s?.topics).toEqual({ live: true, changes: true, transfers: true, checkin: true, chat: false })
    expect(s?.live).toBeNull()
    expect(s?.journey?.journey.legs).toHaveLength(5)
    expect(s?.seen).toEqual({ keys: ['a'], late: 6 })
  })

  it('takes how the device shows the journey live', () => {
    const token = 'a1'.repeat(32)
    expect(cleanWatchSync({ ...base, live: { offset: -2.5 } })?.live).toEqual({ offset: -2.5, activity: null, activityKey: null, start: null })
    expect(cleanWatchSync({ ...base, live: { offset: 0, activity: token, activityKey: 'k', start: token } })?.live).toEqual({ offset: 0, activity: token, activityKey: 'k', start: token })
    // a token without its journey, or one that is no APNs token, counts as none
    expect(cleanWatchSync({ ...base, live: { offset: 0, activity: token } })?.live).toMatchObject({ activity: null, activityKey: null })
    expect(cleanWatchSync({ ...base, live: { offset: 0, start: 'not a token' } })?.live).toMatchObject({ start: null })
    expect(cleanWatchSync({ ...base, live: { offset: 'x' } })?.live).toBeNull()
  })

  it('turns down what is not one', () => {
    expect(cleanWatchSync(null)).toBeNull()
    expect(cleanWatchSync({ ...base, device: 'x' })).toBeNull()
    expect(cleanWatchSync({ ...base, fid: 'short' })).toBeNull()
    expect(cleanWatchSync({ ...base, platform: 'web' })).toBeNull()
  })

  it('drops a broken journey and odd settings', () => {
    const s = cleanWatchSync({ ...base, locale: 'deu', timeZone: 'Europe/<x>', journey: { key: 'k', toLabel: 'K', journey: { legs: [] } } })
    expect(s).toMatchObject({ locale: 'en', timeZone: 'Europe/Berlin', journey: null })
  })

  it('reads a check-in that ended in the background', () => {
    const ended = { tripId: 't', startedAt: 1, line: 'S 1', stop: 'A', reason: 'arrived' }
    expect(cleanWatchSync({ ...base, ended })?.ended).toEqual({ kind: 'checkinEnd', ...ended })
    expect(cleanWatchSync({ ...base, ended: { ...ended, reason: 'user' } })?.ended).toBeNull()
  })
})
