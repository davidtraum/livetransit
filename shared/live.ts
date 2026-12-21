import { BOARDING_SECONDS, isRide, journeyGuide, journeyIssues, journeyPosition, shiftedTail, type JourneyIssue } from './journey'
import { splitLineName } from './lineName'
import { RAIL_MODE_GROUPS } from './modes'
import { shortStation } from './stationName'
import type { Journey, JourneyTransitLeg, JourneyWalkLeg, ModeGroup } from './types'

/*
 * The journey live in a notification that stays (native apps only): on
 * Android an ongoing notification (a "Live Update" from Android 16 on), on iOS
 * a Live Activity on the Lock Screen and in the Dynamic Island. What it says
 * is worked out here, the same way in the app (while it runs) and on the
 * server (while it does not): a card with the words already in the device's
 * language and the times the device counts down to by itself. The native
 * code only draws it. Separate notifications then come only when the journey
 * does not work any more (see `alertWhileLive` in notify.ts).
 */

export const LIVE = {
  /** shown from this long before you have to set off (walks to the first stop included) … */
  leadSeconds: 60 * 60,
  /** … until this long after the arrival (the walk to the address included) */
  afterSeconds: 10 * 60,
  /** on board this soon after the departure and not checked in: asks whether you are in it */
  askSeconds: 5 * 60,
} as const

/** ok: all as planned; warn: works, but watch out; alert: does not work like this; done: arrived */
export type LiveTone = 'ok' | 'warn' | 'alert' | 'done'

/** A stretch of the journey for the progress bar. */
export interface LivePart {
  kind: 'ride' | 'walk' | 'wait'
  /** seconds */
  length: number
  /** the vehicle of a ride, for its color */
  mode: ModeGroup | null
}

export interface LiveCard {
  /** the journey it is about (key of the connection): a card of another journey replaces it */
  key: string
  /** when it was worked out: of two cards the later one wins */
  at: number
  tone: LiveTone
  /** small line on top: where it goes and when it gets there */
  head: string
  /** what to do next */
  title: string
  /** the details: line, time, track, time to change */
  text: string
  /** the vehicle that matters now (to board, or the one you are on); null while walking or arrived */
  line: string | null
  mode: ModeGroup | null
  /** what the countdown counts to (the moment the title is about); null: nothing to count */
  timer: number | null
  /** the whole journey: start (setting off) and end (at the goal) */
  start: number
  end: number
  /** the journey in stretches, from `start` to `end` */
  parts: LivePart[]
  /** the changes, in seconds from `start` */
  marks: number[]
  /** put away at this time */
  until: number
}

/** What the card is worked out from: the journey with its live data, as the app and the server have it. */
export interface LiveInput {
  key: string
  journey: Journey
  /** walk from the last stop to the address searched for (as picked: shifted here) */
  tail: JourneyWalkLeg | null
  incomplete: boolean
  /** where it goes, as the app shows it */
  toLabel: string
  /** the vehicle you are checked in to */
  checkedIn: string | null
  /** server time */
  now: number
}

type Params = Record<string, string | number>

/** The words, in the device's language (vue-i18n in the app, notifyText on the server). */
export interface LiveWords {
  t: (key: string, params?: Params) => string
  /** "09:50" for epoch seconds */
  time: (epoch: number) => string
  /** "12 min", "1 h 5 min" */
  duration: (seconds: number) => string
}

const at = (s: { time: number | null; scheduled: number | null }) => s.time ?? s.scheduled ?? 0
const walkSeconds = (j: Journey, before: number) =>
  j.legs.slice(0, before).reduce((sum, l) => sum + (l.kind === 'walk' ? l.arr - l.dep : 0), 0)

/** Where the journey ends: at the address, or at the last stop while the way there is missing. */
function journeyEnd(j: Journey, tail: JourneyWalkLeg | null, incomplete: boolean): number {
  return !incomplete && tail ? tail.arr : j.arr
}

/** Whether the journey shows live now: from `leadSeconds` before setting off until `afterSeconds` after the arrival. */
export function liveWindow(j: Journey, tail: JourneyWalkLeg | null, incomplete: boolean, now: number): boolean {
  const end = journeyEnd(j, shiftedTail(j, tail), incomplete)
  return now >= j.dep - LIVE.leadSeconds && now <= end + LIVE.afterSeconds
}

/** The journey in stretches (rides, walks and the waits between) and where the changes are. */
function stretches(j: Journey, tail: JourneyWalkLeg | null, start: number): { parts: LivePart[]; marks: number[]; end: number } {
  const parts: LivePart[] = []
  const marks: number[] = []
  let cursor = start
  const push = (kind: LivePart['kind'], length: number, mode: ModeGroup | null = null) => {
    if (length >= 1) parts.push({ kind, length: Math.round(length), mode })
  }
  const legs = tail ? [...j.legs, tail] : j.legs
  const rides = legs.filter(isRide)
  for (const leg of legs) {
    const [from, to] = isRide(leg) ? [at(leg.from), at(leg.to)] : [leg.dep, leg.arr]
    if (from > cursor) push('wait', from - cursor)
    const begin = Math.max(from, cursor)
    push(isRide(leg) ? 'ride' : 'walk', to - begin, isRide(leg) ? leg.mode : null)
    cursor = Math.max(cursor, to)
    // a change: where a ride ends and another one follows
    if (isRide(leg) && leg !== rides[rides.length - 1]) marks.push(Math.round(cursor - start))
  }
  return { parts, marks, end: cursor }
}

/** "RE 5", or "Bus 460" for a bare number that says nothing on its own (as on the journey page) */
function lineText(leg: JourneyTransitLeg, w: LiveWords): string {
  const name = splitLineName(leg.line).line
  return /^\d+$/.test(name) ? `${w.t(`modes.${leg.mode}`)} ${name}` : name
}

/** "Gleis 7" / "Steig 3"; null without a track */
function platform(leg: JourneyTransitLeg, end: 'from' | 'to', w: LiveWords): string | null {
  const track = leg[end].track
  return track ? w.t(`notify.platform.${RAIL_MODE_GROUPS.has(leg.mode) ? 'track' : 'bay'}`, { track }) : null
}

/** A problem on the journey in words, as the app says it (`issueText`). */
export function liveIssueText(i: JourneyIssue, w: LiveWords): string {
  const line = i.line ? splitLineName(i.line).line : ''
  return w.t(`current.issue.${i.kind}`, { line, place: i.place ? shortStation(i.place) : '', track: i.track ?? '', n: i.minutes ?? 0 })
}

const join = (...parts: (string | null | undefined | false)[]) => parts.filter((p): p is string => !!p).join(' · ')

/**
 * The card for the journey right now; null outside its window (too early, or
 * long arrived). What to do next and the moment it is about, the problems on
 * the rest of the way first.
 */
export function liveCard(input: LiveInput, w: LiveWords): LiveCard | null {
  const { journey: j, incomplete, now, checkedIn } = input
  if (!j.legs.some(isRide)) return null
  const tail = shiftedTail(j, input.tail)
  if (!liveWindow(j, input.tail, incomplete, now)) return null

  const start = j.dep
  const { parts, marks, end } = stretches(j, incomplete ? null : tail, start)
  const until = journeyEnd(j, tail, incomplete) + LIVE.afterSeconds
  const goal = shortStation(input.toLabel)

  // on top: the goal, and when you get there (with the delay)
  const rides = j.legs.filter(isRide)
  const last = rides[rides.length - 1]
  const late = last.to.time != null && last.to.scheduled != null ? Math.round((last.to.time - last.to.scheduled) / 60) : 0
  const arrival = journeyEnd(j, tail, incomplete)
  const head = incomplete
    ? goal
    : late >= 1 && !last.cancelled
      ? w.t('liveJourney.headLate', { goal, time: w.time(arrival), n: late })
      : w.t('liveJourney.head', { goal, time: w.time(arrival) })

  const pos = journeyPosition(j, now, checkedIn)
  const guide = journeyGuide(j, pos, now, checkedIn, incomplete ? null : tail)
  const ride = (i: number) => j.legs[i] as JourneyTransitLeg

  let title: string
  let text: string
  let timer: number | null = null
  let vehicle: JourneyTransitLeg | null = null
  let done = false

  if (!guide && incomplete) {
    // the last ride is done and the way on is missing: the problem below says so
    title = ''
    text = ''
  } else if (!guide) {
    done = true
    title = w.t('liveJourney.title.arrived', { place: goal })
    text = w.t('liveJourney.text.arrives', { time: w.time(arrival) })
  } else if (guide.kind === 'walk') {
    title = w.t('liveJourney.title.walk', { place: goal })
    text = w.t('liveJourney.text.arrives', { time: w.time(arrival) })
    timer = arrival
  } else if (guide.kind === 'onboard') {
    const leg = ride(guide.ride)
    const next = guide.next === null ? null : ride(guide.next)
    vehicle = leg
    const arrives = at(leg.to)
    timer = arrives
    const stop = shortStation(guide.at)
    // just left and not checked in: are you in it?
    if (!guide.checkedIn && !leg.cancelled && now - at(leg.from) <= LIVE.askSeconds) {
      title = w.t('liveJourney.title.sitIn', { line: lineText(leg, w) })
      text = join(w.t('liveJourney.text.checkIn'), w.t('liveJourney.text.arrivesAt', { stop, time: w.time(arrives) }))
    } else if (next) {
      const where = platform(next, 'from', w)
      title = w.t('liveJourney.title.nextChange', { stop })
      text = join(
        w.t('liveJourney.text.arrives', { time: w.time(arrives) }),
        w.t(where ? 'liveJourney.text.thenPlatform' : 'liveJourney.text.then', { line: lineText(next, w), time: w.time(at(next.from)), platform: where ?? '' }),
      )
    } else {
      const where = platform(leg, 'to', w)
      title = w.t('liveJourney.title.arrive', { stop })
      text = w.t(where ? 'liveJourney.text.arrivesPlatform' : 'liveJourney.text.arrives', { time: w.time(arrives), platform: where ?? '' })
    }
  } else {
    // before the start or changing: the next ride
    const leg = ride(guide.ride)
    vehicle = leg
    const departs = at(leg.from)
    const line = lineText(leg, w)
    const stop = shortStation(leg.from.name)
    const where = platform(leg, 'from', w)
    const leaves = w.t(where ? 'liveJourney.text.leavesPlatform' : 'liveJourney.text.leaves', { line, time: w.time(departs), platform: where ?? '' })
    const departure = w.t(where ? 'liveJourney.text.departsPlatform' : 'liveJourney.text.departs', { time: w.time(departs), platform: where ?? '' })
    timer = departs
    if (guide.boarding) {
      title = w.t('liveJourney.title.board', { line })
      text = departure
    } else if (guide.kind === 'change') {
      title = w.t('liveJourney.title.change', { stop: shortStation(guide.at) })
      text = leaves
    } else if (walkSeconds(j, guide.ride) > 0) {
      // with a walk to the stop: when to set off, then on the way
      const leaveAt = departs - walkSeconds(j, guide.ride)
      title = w.t(now < leaveAt ? 'liveJourney.title.setOff' : 'liveJourney.title.onTheWay', { stop })
      text = leaves
      if (now < leaveAt) timer = leaveAt
    } else {
      title = w.t('liveJourney.title.departs', { line, stop })
      text = departure
    }
  }

  // what goes wrong comes first: a problem takes the title (and asks for another way), a warning goes before the details
  const issues = journeyIssues(j, now, incomplete, checkedIn)
  const problem = issues.find((i) => i.severity === 'problem')
  const warning = issues.find((i) => i.severity === 'warning' && i.kind !== 'late')
  let tone: LiveTone = done ? 'done' : 'ok'
  if (problem) {
    tone = 'alert'
    text = join(title, w.t('liveJourney.text.findOther'))
    title = liveIssueText(problem, w)
  } else if (warning) {
    tone = 'warn'
    text = join(liveIssueText(warning, w), text)
  } else if (!done && late * 60 >= 5 * 60) tone = 'warn'

  return {
    key: input.key,
    at: now,
    tone,
    head,
    title,
    text,
    line: vehicle ? lineText(vehicle, w) : null,
    mode: vehicle ? vehicle.mode : null,
    timer: timer !== null && timer > now ? timer : null,
    start,
    end: Math.max(end, start + 1),
    parts,
    marks,
    until,
  }
}

/** Everything that is shown: two cards with the same signature look alike (the time worked out does not count). */
export function liveSignature(c: LiveCard): string {
  const { at: _at, ...rest } = c
  return JSON.stringify(rest)
}

/** The card with its times on the device's clock (`offset`: server clock minus device clock, seconds). */
export function onDeviceClock(c: LiveCard, offset: number): LiveCard {
  const shift = (t: number) => Math.round(t - offset)
  return {
    ...c,
    at: shift(c.at),
    timer: c.timer === null ? null : shift(c.timer),
    start: shift(c.start),
    end: shift(c.end),
    until: shift(c.until),
  }
}

/**
 * When the card changes next by itself (server time), null for not before the
 * live data does: the start of its window, setting off, boarding, each
 * departure and arrival, the end of the question whether you are on board, the
 * arrival at the address and the end of the window.
 */
export function liveChangesAt(input: Omit<LiveInput, 'key' | 'toLabel'>): number | null {
  const { journey: j, now } = input
  if (!j.legs.some(isRide)) return null
  const tail = shiftedTail(j, input.tail)
  const end = journeyEnd(j, tail, input.incomplete)
  // setting off to the first stop
  const times = [j.dep - LIVE.leadSeconds, j.dep, end, end + LIVE.afterSeconds]
  for (const l of j.legs.filter(isRide)) {
    const departs = at(l.from)
    times.push(departs - BOARDING_SECONDS, departs, departs + LIVE.askSeconds, at(l.to))
  }
  const ahead = times.filter((t) => t > now)
  return ahead.length ? Math.min(...ahead) : null
}

/* ---- what goes to the native code ---- */

/** The card as the iOS Live Activity reads it (its ContentState): without the stretches, which it does not draw. */
export function activityState(c: LiveCard) {
  return { tone: c.tone, head: c.head, title: c.title, text: c.text, line: c.line, mode: c.mode, timer: c.timer, start: c.start, end: c.end, at: c.at }
}
