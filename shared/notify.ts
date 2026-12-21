import { cleanJourney } from './saved'
import { changeTimes, isRide, journeyIssues, unboardable, type IssueKind } from './journey'
import { RAIL_MODE_GROUPS } from './modes'
import type { Journey, JourneyTransitLeg, JourneyWalkLeg, ModeGroup } from './types'

/*
 * Notifications about the journey in the native apps, also while the app is
 * closed: the app hands the server its journey and check-in (`WatchSync`), a
 * Durable Object per device keeps looking at the live data and sends a push
 * when something is due. Which notifications are due, and when to look
 * again, is decided here, the same way in the app (what you have seen) and
 * on the server (what to send). Words come later, in the device's language.
 */

/**
 * What can be switched on and off, each on its own. `live` is the journey live
 * in a notification that stays (shared/live.ts): while it shows, the other
 * topics about the journey are in it, and only what breaks the journey comes
 * on its own (`alertWhileLive`).
 */
export const NOTE_TOPICS = ['live', 'changes', 'transfers', 'checkin', 'chat'] as const
export type NoteTopic = (typeof NOTE_TOPICS)[number]
export type NoteTopics = Record<NoteTopic, boolean>

export const ALL_TOPICS: NoteTopics = { live: true, changes: true, transfers: true, checkin: true, chat: true }

export const NOTIFY = {
  /** "set off now" comes this long before you have to leave (walks to the first stop included) */
  setOffSeconds: 10 * 60,
  /** "get off soon" (change or goal) comes this long before the arrival */
  getOffSeconds: 4 * 60,
  /** a reminder whose moment the server missed is still sent this long after it */
  lateWindowSeconds: 60,
  /** "check in now" comes when a ride leaves and is worth saying until this long after */
  boardWindowSeconds: 5 * 60,
  /** the delay at the goal is worth a word again once it changed by this much */
  delayStepMinutes: 5,
  /** live data is looked at this often while the journey runs or starts soon … */
  pollSeconds: 60,
  /** … this often while it starts within the next two hours … */
  pollSoonSeconds: 3 * 60,
  /** … and this often before that */
  pollAheadSeconds: 30 * 60,
  /** "soon": from this long before the start */
  soonSeconds: 45 * 60,
  /** "ahead": from this long before the start; earlier the live data hardly knows anything */
  aheadSeconds: 2 * 3600,
  /** a journey is let go this long after its end */
  afterEndSeconds: 10 * 60,
  /** notification keys remembered per device */
  maxKeys: 200,
  /** POST /api/watch */
  maxBodyChars: 120_000,
} as const

/** A notification as decided, without words. */
export type Note =
  /** something on the rest of the journey does not work as planned (see `journeyIssues`) */
  | {
      kind: 'issue'
      issue: Exclude<IssueKind, 'late'>
      tripId: string | null
      line: string | null
      place: string | null
      track: string | null
      /** a track of a train, or the bay of a bus */
      rail: boolean
      minutes: number | null
      /** departure of the ride it is about */
      time: number | null
    }
  /** the arrival at the goal moved: `minutes` late now (below `delayStepMinutes`: back on time) */
  | { kind: 'delay'; minutes: number; time: number; place: string }
  /** time to set off to the first ride, or to board it right where you are (`walk` false) */
  | { kind: 'setOff'; tripId: string; line: string; stop: string; time: number; track: string | null; rail: boolean; walk: boolean; leaveAt: number }
  /** getting off soon at `at` to change to `line` (leaving at `time`, `spare` seconds to change; negative: missed) */
  | { kind: 'change'; tripId: string; at: string; arrives: number; line: string; time: number; track: string | null; rail: boolean; spare: number }
  /** getting off soon at the goal */
  | { kind: 'arrive'; tripId: string; at: string; arrives: number }
  /** a ride of the journey leaves (at `time`) and you are not checked in to it: check in now */
  | { kind: 'board'; tripId: string; line: string; mode: ModeGroup; stop: string; time: number }
  /** the check-in has ended (`reason` as the device says, or `timeout` when its time ran out on the server) */
  | { kind: 'checkinEnd'; tripId: string; startedAt: number; line: string; stop: string; reason: CheckinEndNote }
  /** a message in the chat of the vehicle you are checked in to */
  | { kind: 'chat'; tripId: string; line: string; name: string; text: string }

export type CheckinEndNote = 'arrived' | 'timeout' | 'off-route' | 'elsewhere'

/** Problems that break the journey: a ride that falls out or does not stop, a connection that cannot be made, no way on. */
const BREAKING: ReadonlySet<IssueKind> = new Set<IssueKind>(['cancelled', 'skipped', 'missed', 'gap'])

/**
 * Whether a note still comes on its own while the journey shows live: when a
 * train or connection can no longer be reached, and what is not about the
 * journey (chat, the end of the check-in). Everything else is in the live notification.
 */
export const alertWhileLive = (n: Note): boolean => (n.kind === 'issue' ? BREAKING.has(n.issue) : n.kind === 'chat' || n.kind === 'checkinEnd')

export const noteTopic = (n: Note): NoteTopic =>
  n.kind === 'issue' || n.kind === 'delay'
    ? 'changes'
    : n.kind === 'checkinEnd' || n.kind === 'board'
      ? 'checkin'
      : n.kind === 'chat'
        ? 'chat'
        : 'transfers'

/** Same key, same notification: each key is sent once. The delay goes by its minutes instead (see `freshNotes`). */
export function noteKey(n: Note): string {
  switch (n.kind) {
    case 'issue':
      return `issue|${n.issue}|${n.tripId ?? ''}|${n.place ?? ''}|${n.track ?? ''}`
    case 'delay':
      return 'delay'
    case 'setOff':
    case 'arrive':
    case 'board':
      return `${n.kind}|${n.tripId}`
    case 'change':
      return `change|${n.tripId}|${n.at}`
    case 'checkinEnd':
      return `checkinEnd|${n.tripId}|${n.startedAt}`
    case 'chat':
      return `chat|${n.tripId}`
  }
}

/** The check-in as the server needs to know it. */
export interface WatchedCheckin {
  tripId: string
  line: string
  alightName: string
  startedAt: number
  /** ends on its own at this time (server clock), as the app would end it */
  deadline: number
}

/** What the server looks at: the journey with the live data of its vehicles, and the check-in. */
export interface WatchView {
  journey: Journey | null
  tail: JourneyWalkLeg | null
  incomplete: boolean
  checkin: WatchedCheckin | null
  now: number
}

const time = (s: { time: number | null; scheduled: number | null }) => s.time ?? s.scheduled ?? 0
const walkBefore = (j: Journey, index: number) => j.legs.slice(0, index).reduce((s, l) => s + (l.kind === 'walk' ? l.arr - l.dep : 0), 0)

/** Index of the next ride after leg `i`, -1 if none. */
function nextRide(j: Journey, i: number): number {
  for (let k = i + 1; k < j.legs.length; k++) if (isRide(j.legs[k])) return k
  return -1
}

/** Delay at the goal in whole minutes; null while the last ride has no live time or falls out. */
export function goalDelay(j: Journey): { minutes: number; time: number; place: string } | null {
  const rides = j.legs.filter(isRide)
  const last = rides[rides.length - 1]
  if (!last || last.cancelled || last.to.time == null || last.to.scheduled == null) return null
  return { minutes: Math.max(0, Math.round((last.to.time - last.to.scheduled) / 60)), time: last.to.time, place: last.to.name }
}

/** When "get off soon" is due for ride `leg`, and the note itself. */
function getOffNote(j: Journey, i: number): { at: number; note: Note } | null {
  const leg = j.legs[i] as JourneyTransitLeg
  if (unboardable(leg) || leg.to.cancelled) return null
  const arrives = time(leg.to)
  const k = nextRide(j, i)
  if (k < 0) return { at: arrives - NOTIFY.getOffSeconds, note: { kind: 'arrive', tripId: leg.tripId, at: leg.to.name, arrives } }
  const next = j.legs[k] as JourneyTransitLeg
  const c = changeTimes(j, i, k)
  const spare = c.available - c.needed
  return {
    at: arrives - NOTIFY.getOffSeconds,
    note: {
      kind: 'change',
      tripId: leg.tripId,
      at: leg.to.name,
      arrives,
      line: next.line,
      time: time(next.from),
      track: next.from.track,
      rail: RAIL_MODE_GROUPS.has(next.mode),
      spare,
    },
  }
}

/** When "set off" is due for the first ride, and the note itself; null once you are on it or it is gone. */
function setOffNote(j: Journey, checkedInTrip: string | null): { at: number; note: Note } | null {
  const i = j.legs.findIndex(isRide)
  if (i < 0) return null
  const leg = j.legs[i] as JourneyTransitLeg
  if (unboardable(leg) || checkedInTrip === leg.tripId) return null
  const departs = time(leg.from)
  const walk = walkBefore(j, i)
  const leaveAt = departs - walk
  return {
    at: leaveAt - NOTIFY.setOffSeconds,
    note: {
      kind: 'setOff',
      tripId: leg.tripId,
      line: leg.line,
      stop: leg.from.name,
      time: departs,
      track: leg.from.track,
      rail: RAIL_MODE_GROUPS.has(leg.mode),
      walk: walk > 0,
      leaveAt,
    },
  }
}

/** The reminders of a journey with the time each one is due. */
function reminders(v: WatchView): { at: number; until: number; note: Note }[] {
  const j = v.journey
  if (!j) return []
  const checkedIn = v.checkin?.tripId ?? null
  const out: { at: number; until: number; note: Note }[] = []
  const start = setOffNote(j, checkedIn)
  if (start) {
    const departs = (start.note as Extract<Note, { kind: 'setOff' }>).time
    out.push({ ...start, until: departs })
  }
  j.legs.forEach((l, i) => {
    if (!isRide(l)) return
    // it leaves: time to check in, unless you are in it already
    if (!unboardable(l) && checkedIn !== l.tripId) {
      const departs = time(l.from)
      const note: Note = { kind: 'board', tripId: l.tripId, line: l.line, mode: l.mode, stop: l.from.name, time: departs }
      out.push({ at: departs, until: departs + NOTIFY.boardWindowSeconds, note })
    }
    const off = getOffNote(j, i)
    // no reminder to get off where the way on is missing
    if (off && !(off.note.kind === 'arrive' && v.incomplete)) out.push({ ...off, until: time(l.to) + NOTIFY.lateWindowSeconds })
  })
  return out
}

/**
 * Everything due right now: what goes wrong on the rest of the journey, the
 * delay at the goal, reminders in their moment, and the end of a check-in
 * whose time is up. Whether it was sent already is for `freshNotes` to say.
 */
export function dueNotes(v: WatchView): Note[] {
  const out: Note[] = []
  const j = v.journey
  const checkedIn = v.checkin?.tripId ?? null
  if (j) {
    for (const i of journeyIssues(j, v.now, v.incomplete, checkedIn)) {
      if (i.kind === 'late') continue
      const leg = j.legs[i.leg]
      const ride = leg && isRide(leg) ? leg : null
      out.push({
        kind: 'issue',
        issue: i.kind,
        tripId: ride?.tripId ?? null,
        line: i.line,
        place: i.place,
        track: i.track ?? null,
        rail: ride ? RAIL_MODE_GROUPS.has(ride.mode) : true,
        minutes: i.minutes ?? null,
        time: ride ? time(ride.from) : null,
      })
    }
    const delay = goalDelay(j)
    if (delay && !v.incomplete && delay.time > v.now) out.push({ kind: 'delay', ...delay })
    for (const r of reminders(v)) if (r.at <= v.now && v.now < r.until) out.push(r.note)
  }
  const c = v.checkin
  if (c && v.now >= c.deadline) {
    out.push({ kind: 'checkinEnd', tripId: c.tripId, startedAt: c.startedAt, line: c.line, stop: c.alightName, reason: 'timeout' })
  }
  return out
}

/** What was sent to a device already (or seen in the app). */
export interface NoteMemory {
  keys: string[]
  /** delay at the goal last told, in minutes */
  late: number
}

export const emptyMemory = (): NoteMemory => ({ keys: [], late: 0 })

/** The notes not sent yet: new keys, and the delay once it moved by `delayStepMinutes`. */
export function freshNotes(due: readonly Note[], memory: NoteMemory): Note[] {
  const sent = new Set(memory.keys)
  return due.filter((n) => (n.kind === 'delay' ? Math.abs(n.minutes - memory.late) >= NOTIFY.delayStepMinutes : !sent.has(noteKey(n))))
}

/** Memory after `notes` were sent. A delay that is no longer known keeps the last one told. */
export function remember(memory: NoteMemory, notes: readonly Note[]): NoteMemory {
  const keys = [...memory.keys]
  let late = memory.late
  for (const n of notes) {
    if (n.kind === 'delay') late = n.minutes
    else {
      const k = noteKey(n)
      if (!keys.includes(k)) keys.push(k)
    }
  }
  return { keys: keys.slice(-NOTIFY.maxKeys), late }
}

/** Whether the journey is over and can be let go. */
export function journeyOver(j: Journey, tail: JourneyWalkLeg | null, now: number): boolean {
  const end = Math.max(j.arr, j.scheduledArr) + (tail ? tail.arr - tail.dep : 0)
  return now > end + NOTIFY.afterEndSeconds
}

/**
 * When to look again (server time), null for never: the next reminder that
 * is not sent yet, the end of the check-in, and in between the live data as
 * often as the journey needs (more often the closer it is).
 */
export function nextCheck(v: WatchView, memory: NoteMemory): number | null {
  const sent = new Set(memory.keys)
  const times: number[] = []
  if (v.journey && !journeyOver(v.journey, v.tail, v.now)) {
    const start = v.journey.dep
    if (v.now < start - NOTIFY.aheadSeconds) times.push(Math.min(v.now + NOTIFY.pollAheadSeconds, start - NOTIFY.aheadSeconds))
    else if (v.now < start - NOTIFY.soonSeconds) times.push(Math.min(v.now + NOTIFY.pollSoonSeconds, start - NOTIFY.soonSeconds))
    else times.push(v.now + NOTIFY.pollSeconds)
    for (const r of reminders(v)) if (r.at > v.now && !sent.has(noteKey(r.note))) times.push(r.at)
  }
  if (v.checkin) times.push(Math.max(v.checkin.deadline, v.now))
  return times.length ? Math.max(v.now + 5, Math.min(...times)) : null
}

/** The rides still worth loading live data for: not arrived yet, as far as known (with a margin for delays since). */
export function ridesToLoad(j: Journey, now: number): string[] {
  const ids = j.legs.filter(isRide).filter((l) => time(l.to) + 30 * 60 > now).map((l) => l.tripId)
  return [...new Set(ids)]
}

/* ---- what the app sends: POST /api/watch ---- */

export const PLATFORMS = ['android', 'ios'] as const
export type PushPlatform = (typeof PLATFORMS)[number]

export interface WatchedJourney {
  /** savedKey of the connection: a new one starts with a clean memory */
  key: string
  journey: Journey
  tail: JourneyWalkLeg | null
  incomplete: boolean
  /** where it goes, as the app shows it */
  toLabel: string
}

/** How the device shows the journey live (null: not at all, e.g. switched off or not allowed). */
export interface LiveTarget {
  /** server clock minus device clock in seconds: the times of the live notification go out on the device's clock */
  offset: number
  /** iOS: push token of the Live Activity of the journey `activityKey` */
  activity: string | null
  activityKey: string | null
  /** iOS 17.2 and later: the token to start a Live Activity by push */
  start: string | null
}

export interface WatchSync {
  device: string
  /** where pushes go: the Firebase Installation ID of the app */
  fid: string
  platform: PushPlatform
  locale: string
  timeZone: string
  topics: NoteTopics
  journey: WatchedJourney | null
  checkin: WatchedCheckin | null
  /** what the app shows right now (it is in front): not worth a notification */
  seen: NoteMemory | null
  /** a check-in that ended on the device while the app was in the background */
  ended: Extract<Note, { kind: 'checkinEnd' }> | null
  /** the journey live in a notification that stays: how this device does it */
  live: LiveTarget | null
}

/** The random id of an install (lib/device.ts in the app). */
export const DEVICE_ID = /^[A-Za-z0-9-]{8,64}$/
const FID = /^[\w:.-]{16,4096}$/
const LOCALE = /^[a-z]{2}$/
const TIME_ZONE = /^[A-Za-z0-9_+\-/]{1,64}$/
/** APNs tokens (of a Live Activity, or to start one): hex */
export const APNS_TOKEN = /^[0-9a-fA-F]{32,400}$/
const END_REASONS: readonly CheckinEndNote[] = ['arrived', 'timeout', 'off-route', 'elsewhere']

const str = (v: unknown, max = 300): v is string => typeof v === 'string' && v.length > 0 && v.length <= max
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

function cleanTopics(raw: unknown): NoteTopics {
  const t = obj(raw) ?? {}
  return Object.fromEntries(NOTE_TOPICS.map((k) => [k, t[k] !== false])) as NoteTopics
}

function cleanWatchedJourney(raw: unknown): WatchedJourney | null {
  const r = obj(raw)
  if (!r || !str(r.key, 4000) || !str(r.toLabel, 300)) return null
  const journey = cleanJourney(r.journey)
  if (!journey || !journey.legs.some(isRide)) return null
  const tailJourney = r.tail ? cleanJourney({ dep: 0, arr: 0, scheduledDep: 0, scheduledArr: 0, transfers: 0, legs: [r.tail] }) : null
  const tail = tailJourney?.legs[0]?.kind === 'walk' ? tailJourney.legs[0] : null
  return { key: r.key, journey, tail, incomplete: r.incomplete === true, toLabel: r.toLabel }
}

function cleanCheckin(raw: unknown): WatchedCheckin | null {
  const r = obj(raw)
  if (!r || !str(r.tripId) || !str(r.line, 100) || !str(r.alightName, 300) || !num(r.startedAt) || !num(r.deadline)) return null
  return { tripId: r.tripId, line: r.line, alightName: r.alightName, startedAt: r.startedAt, deadline: r.deadline }
}

function cleanMemory(raw: unknown): NoteMemory | null {
  const r = obj(raw)
  if (!r || !Array.isArray(r.keys) || !num(r.late)) return null
  const keys = r.keys.filter((k): k is string => str(k, 1000)).slice(-NOTIFY.maxKeys)
  return { keys, late: Math.max(0, Math.round(r.late)) }
}

function cleanEnded(raw: unknown): WatchSync['ended'] {
  const r = obj(raw)
  if (!r || !str(r.tripId) || !num(r.startedAt) || !str(r.line, 100) || !str(r.stop, 300)) return null
  if (!END_REASONS.includes(r.reason as CheckinEndNote)) return null
  return { kind: 'checkinEnd', tripId: r.tripId, startedAt: r.startedAt, line: r.line, stop: r.stop, reason: r.reason as CheckinEndNote }
}

function cleanLive(raw: unknown): LiveTarget | null {
  const r = obj(raw)
  if (!r || !num(r.offset) || Math.abs(r.offset) > 7 * 24 * 3600) return null
  const token = (v: unknown) => (typeof v === 'string' && APNS_TOKEN.test(v) ? v : null)
  const activity = token(r.activity)
  const activityKey = activity && str(r.activityKey, 4000) ? r.activityKey : null
  return { offset: r.offset, activity: activityKey ? activity : null, activityKey, start: token(r.start) }
}

/** Validates the body of POST /api/watch; null if unusable. A broken journey or check-in counts as none. */
export function cleanWatchSync(raw: unknown): WatchSync | null {
  const r = obj(raw)
  if (!r) return null
  if (typeof r.device !== 'string' || !DEVICE_ID.test(r.device)) return null
  if (typeof r.fid !== 'string' || !FID.test(r.fid)) return null
  if (!PLATFORMS.includes(r.platform as PushPlatform)) return null
  return {
    device: r.device,
    fid: r.fid,
    platform: r.platform as PushPlatform,
    locale: typeof r.locale === 'string' && LOCALE.test(r.locale) ? r.locale : 'en',
    timeZone: typeof r.timeZone === 'string' && TIME_ZONE.test(r.timeZone) ? r.timeZone : 'Europe/Berlin',
    topics: cleanTopics(r.topics),
    journey: r.journey ? cleanWatchedJourney(r.journey) : null,
    checkin: r.checkin ? cleanCheckin(r.checkin) : null,
    seen: r.seen ? cleanMemory(r.seen) : null,
    ended: r.ended ? cleanEnded(r.ended) : null,
    live: r.live ? cleanLive(r.live) : null,
  }
}
