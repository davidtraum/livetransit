import { addSlots, delayArea, delayLine, delaySlot, PUNCTUAL_SECONDS, usualDelay } from '../../shared/delays'
import { toModeGroup } from '../../shared/modes'
import type { Bounds } from '../../shared/tiles'
import type { DelayProfile, DelayRecord, ModeGroup, UsualDelay } from '../../shared/types'
import type { StatsSweep } from './stats'
import { toEpoch, UpstreamError, type UpTripSegment } from './upstream'

/*
 * Tracking the delays of every line in Germany. Every SWEEP_MINUTES (cron in
 * wrangler.jsonc) one sweep asks Transitous for all vehicles under way at that
 * moment, about ten calls for the whole country, and files how late each one
 * will be at its next stop: under the area of that stop, the line, and the
 * weekday and hour it was due. Only sums are kept, no single trips, except for
 * the one time each line was latest (its record).
 */

export const SWEEP_MINUTES = 10

/** Germany in boxes the upstream can answer in one go (it refuses areas with too many vehicles; then a box is split). */
export const GERMANY: readonly Bounds[] = [
  { south: 53.3, west: 6.5, north: 55.1, east: 14.5 },
  { south: 51.6, west: 5.9, north: 53.3, east: 10 },
  { south: 51.6, west: 10, north: 53.3, east: 14.8 },
  { south: 50.6, west: 5.8, north: 51.6, east: 8 },
  { south: 50.6, west: 8, north: 51.6, east: 15.1 },
  { south: 49, west: 6.1, north: 50.6, east: 8.6 },
  { south: 49, west: 8.6, north: 50.6, east: 13.3 },
  { south: 47.2, west: 7.5, north: 49, east: 9.9 },
  { south: 47.2, west: 9.9, north: 49, east: 13.9 },
]
/** A box is split at most this often: 1/16 of its width and height. */
const MAX_SPLITS = 4

/** Slots (see SLOT_FIELDS) per line, per area. */
export type AreaDelays = Record<string, number[]>
export type Measurements = Record<string, AreaDelays>

/** The latest a line ever was, by line; kept per area like the slots, but for good. */
export type AreaRecords = Record<string, DelayRecord>
export type Records = Record<string, AreaRecords>
/** Below a minute it is no delay worth remembering. */
const MIN_RECORD = 60

/** Local vehicles "later" than this are bad data (stuck trips); trains and coaches do get hours late. */
const MAX_LOCAL_DELAY = 3600
const MAX_DELAY = 6 * 3600
/** Nobody leaves this early: the feed matched the vehicle to the wrong trip. */
const MIN_DELAY = -20 * 60
const LONG_RUNS: ReadonlySet<ModeGroup> = new Set(['longdistance', 'regional', 'suburban', 'coach'])

const GERMAN_STOP = /_de:\d{5}:/
/** trip ids are "20261222_17:28_de-DELFI_3528349851": date, time, feed, id */
const GERMAN_FEED = /^\d{8}_\d{2}:\d{2}_de-/

/** Takes in the vehicles of a sweep box by box (a trip on the edge comes with both boxes, but counts once). */
export class Sweep {
  readonly found: Measurements = {}
  readonly records: Records = {}
  count = 0
  private seen = new Set<string>()
  /** areas with a stop of the German timetable, and what waits to see if its area is one */
  private german = new Set<string>()
  private foreign: { area: string; line: string; due: number; delay: number; stop: string }[] = []

  /** `stats`: what the statistics about all of Germany are counted from (stats.ts); it gets the same vehicles. */
  constructor(private stats?: StatsSweep) {}

  add(segments: readonly UpTripSegment[]) {
    for (const s of segments) {
      const trip = s.trips[0]
      const { lat, lon } = s.to
      if (!trip || !Number.isFinite(lat) || !Number.isFinite(lon)) continue
      const area = delayArea(lat, lon)
      const germanStop = GERMAN_STOP.test(s.to.stopId ?? '')
      if (germanStop) this.german.add(area)
      this.stats?.see(s.from)
      this.stats?.see(s.to)
      if (!s.realTime || this.seen.has(trip.tripId)) continue
      this.seen.add(trip.tripId)

      const name = trip.displayName || trip.routeShortName || ''
      const mode = toModeGroup(s.mode, name)
      const line = mode && delayLine(mode, name)
      const arr = toEpoch(s.arrival)
      const due = toEpoch(s.scheduledArrival)
      if (!mode || !line || arr === null || due === null) continue
      const delay = arr - due
      if (delay < MIN_DELAY || delay > (LONG_RUNS.has(mode) ? MAX_DELAY : MAX_LOCAL_DELAY)) continue

      const germanFeed = GERMAN_FEED.test(trip.tripId)
      this.stats?.add({ trip: trip.tripId, mode, name, from: s.from, to: s.to, delay, due, german: germanFeed })
      if (germanStop || germanFeed) this.file(area, line, due, delay, s.to.name)
      // long-distance coaches have a feed of their own (Flixbus): they count where German stops are
      else if (mode === 'coach' || mode === 'longdistance') this.foreign.push({ area, line, due, delay, stop: s.to.name })
    }
  }

  /** Call once after the last box. */
  finish(): Measurements {
    for (const f of this.foreign) if (this.german.has(f.area)) this.file(f.area, f.line, f.due, f.delay, f.stop)
    this.foreign = []
    return this.found
  }

  private file(area: string, line: string, due: number, delay: number, stop: string) {
    const lines = (this.found[area] ??= {})
    const one = [delaySlot(due), 1, Math.max(0, delay), delay >= PUNCTUAL_SECONDS ? 1 : 0]
    lines[line] = lines[line] ? addSlots(lines[line], one) : one
    if (delay >= MIN_RECORD) addRecords((this.records[area] ??= {}), { [line]: { delay, at: due, stop } })
    this.count++
  }
}

function quarters(b: Bounds): Bounds[] {
  const lat = (b.south + b.north) / 2
  const lon = (b.west + b.east) / 2
  return [
    { ...b, north: lat, east: lon },
    { ...b, north: lat, west: lon },
    { ...b, south: lat, east: lon },
    { ...b, south: lat, west: lon },
  ]
}

/**
 * One sweep over Germany, a box at a time. A box that fails is left out this
 * time; when the upstream is busy (429) the rest is, too.
 */
export async function sweepGermany(
  load: (b: Bounds) => Promise<UpTripSegment[]>,
  stats?: StatsSweep,
): Promise<{ found: Measurements; records: Records; count: number; failed: number }> {
  const sweep = new Sweep(stats)
  let failed = 0
  let busy = false

  const visit = async (b: Bounds, splits: number): Promise<void> => {
    if (busy) {
      failed++
      return
    }
    try {
      sweep.add(await load(b))
    } catch (e) {
      if (e instanceof UpstreamError && e.status === 422 && splits < MAX_SPLITS) {
        for (const q of quarters(b)) await visit(q, splits + 1)
        return
      }
      if (e instanceof UpstreamError && e.status === 429) busy = true
      else console.error('delay sweep', e)
      failed++
    }
  }
  for (const b of GERMANY) await visit(b, 0)
  return { found: sweep.finish(), records: sweep.records, count: sweep.count, failed }
}

/** Adds `more` to `into` (which is changed). */
export function addMeasurements(into: Measurements, more: Measurements) {
  for (const [area, lines] of Object.entries(more)) addLines((into[area] ??= {}), lines)
}

function addLines(into: AreaDelays, more: AreaDelays) {
  for (const [line, slots] of Object.entries(more)) into[line] = into[line] ? addSlots(into[line], slots) : slots
}

/** Takes over what is later than known (the first one stays when equal); says if anything was. */
function addRecords(into: AreaRecords, more: AreaRecords): boolean {
  let changed = false
  for (const [line, record] of Object.entries(more)) {
    if (Object.hasOwn(into, line) && into[line].delay >= record.delay) continue
    into[line] = record
    changed = true
  }
  return changed
}

/* ---- keeping them ---- */

/** What the store needs of a Durable Object's storage. */
export interface DelayStorage {
  get<T>(key: string): Promise<T | undefined>
  get<T>(keys: string[]): Promise<Map<string, T>>
  put(key: string, value: unknown): Promise<void>
  put(entries: Record<string, unknown>): Promise<void>
  delete(keys: string[]): Promise<number>
  list<T>(options: { prefix: string; limit?: number }): Promise<Map<string, T>>
  transaction<T>(run: () => Promise<T>): Promise<T>
}

/** The storage takes this many keys per call. */
const BATCH = 128
/** Sweeps are collected and added to the areas in one go: once an hour rewrites every area 24 times a day, not 144. */
const FOLD_SWEEPS = 60 / SWEEP_MINUTES

const KEYS = { since: 'since', pending: 'pending:', delays: 'delays:', pendingRecords: 'pending-records:', records: 'records:' }

/**
 * Two months go into one block, and this many blocks count, the current one
 * included: what is shown is from the last 10 to 12 months.
 */
const PERIODS_KEPT = 6

/** The block a moment belongs to. */
export function delayPeriod(epochSeconds: number): number {
  const d = new Date(epochSeconds * 1000)
  return Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / 2)
}

const areaKey = (period: number, area: string) => `${KEYS.delays}${period}:${area}`

/** A line at a time and place, to look up how late it usually is. */
export interface DelayQuestion {
  mode: ModeGroup
  line: string
  area: string
  /** epoch seconds it is due */
  at: number
}

function* batches<T>(items: readonly T[]): Generator<T[]> {
  for (let i = 0; i < items.length; i += BATCH) yield items.slice(i, i + BATCH)
}

export class DelayStore {
  constructor(private storage: DelayStorage) {}

  /** Keeps what a sweep found; the first one and then every sixth goes on into the areas. */
  async add(found: Measurements, now: number, records: Records = {}): Promise<void> {
    if (Object.keys(found).length === 0) return
    const first = (await this.since()) === null
    if (first) await this.storage.put(KEYS.since, Math.floor(now))
    await this.storage.put(`${KEYS.pending}${Math.floor(now)}`, found)
    // on their own: a value may only be so big
    if (Object.keys(records).length) await this.storage.put(`${KEYS.pendingRecords}${Math.floor(now)}`, records)
    const pending = await this.storage.list<Measurements>({ prefix: KEYS.pending })
    if (first || pending.size >= FOLD_SWEEPS) await this.fold(pending, delayPeriod(now))
  }

  private async fold(pending: Map<string, Measurements>, period: number) {
    const sum: Measurements = {}
    for (const found of pending.values()) addMeasurements(sum, found)
    const pendingRecords = await this.storage.list<Records>({ prefix: KEYS.pendingRecords })
    const records: Records = {}
    for (const found of pendingRecords.values()) for (const area in found) addRecords((records[area] ??= {}), found[area])
    // all or nothing: a sweep must not count twice because this was cut short
    await this.storage.transaction(async () => {
      for (const areas of batches(Object.keys(sum))) {
        const known = await this.storage.get<AreaDelays>(areas.map((a) => areaKey(period, a)))
        const entries: Record<string, AreaDelays> = {}
        for (const area of areas) {
          const lines = known.get(areaKey(period, area)) ?? {}
          addLines(lines, sum[area])
          entries[areaKey(period, area)] = lines
        }
        await this.storage.put(entries)
      }
      for (const areas of batches(Object.keys(records))) {
        const known = await this.storage.get<AreaRecords>(areas.map((a) => KEYS.records + a))
        const entries: Record<string, AreaRecords> = {}
        for (const area of areas) {
          const lines = known.get(KEYS.records + area) ?? {}
          if (addRecords(lines, records[area])) entries[KEYS.records + area] = lines
        }
        if (Object.keys(entries).length) await this.storage.put(entries)
      }
      for (const keys of batches([...pending.keys(), ...pendingRecords.keys()])) await this.storage.delete(keys)
    })
    await this.forget(period - PERIODS_KEPT)
  }

  /** Drops a block that no longer counts. */
  private async forget(period: number) {
    for (;;) {
      const old = await this.storage.list({ prefix: areaKey(period, ''), limit: BATCH })
      if (old.size === 0) return
      await this.storage.delete([...old.keys()])
    }
  }

  /** Some lines (`delayLine`) in some areas, all blocks that count together. */
  private async load(areas: readonly string[], wanted: ReadonlySet<string>, now: number): Promise<Map<string, AreaDelays>> {
    const period = delayPeriod(now)
    const out = new Map<string, AreaDelays>()
    for (let p = period - PERIODS_KEPT + 1; p <= period; p++) {
      for (const batch of batches(areas)) {
        const found = await this.storage.get<AreaDelays>(batch.map((a) => areaKey(p, a)))
        for (const area of batch) {
          const all = found.get(areaKey(p, area))
          if (!all) continue
          // an area has hundreds of lines: only those asked for are worth adding up
          const lines: AreaDelays = {}
          for (const line of wanted) if (Object.hasOwn(all, line)) lines[line] = all[line]
          const known = out.get(area)
          if (known) addLines(known, lines)
          else out.set(area, lines)
        }
      }
    }
    return out
  }

  private async since(): Promise<number | null> {
    return (await this.storage.get<number>(KEYS.since)) ?? null
  }

  /** A line over the week, all of `areas` together. */
  async profile(mode: ModeGroup, line: string, areas: readonly string[], now: number): Promise<DelayProfile> {
    const key = delayLine(mode, line)
    let slots: number[] = []
    if (key) for (const lines of (await this.load(areas, new Set([key]), now)).values()) if (Object.hasOwn(lines, key)) slots = addSlots(slots, lines[key])
    return { since: await this.since(), slots, record: key ? await this.record(key, areas) : null }
  }

  /** The most a line was ever late in any of `areas`. */
  private async record(line: string, areas: readonly string[]): Promise<DelayRecord | null> {
    const best: AreaRecords = {}
    for (const batch of batches(areas)) {
      const found = await this.storage.get<AreaRecords>(batch.map((a) => KEYS.records + a))
      for (const lines of found.values()) if (Object.hasOwn(lines, line)) addRecords(best, { [line]: lines[line] })
    }
    return best[line] ?? null
  }

  /** How late some lines usually are, one answer per question (null = not known). */
  async usual(questions: readonly DelayQuestion[], now: number): Promise<(UsualDelay | null)[]> {
    const since = await this.since()
    if (since === null) return questions.map(() => null)
    const wanted = new Set(questions.flatMap((q) => delayLine(q.mode, q.line) ?? []))
    const areas = await this.load([...new Set(questions.map((q) => q.area))], wanted, now)
    return questions.map((q) => {
      const key = delayLine(q.mode, q.line)
      const lines = areas.get(q.area)
      const slots = key && lines && Object.hasOwn(lines, key) ? lines[key] : null
      const usual = slots && usualDelay({ slots, since }, q.at)
      return usual && { ...usual, area: q.area }
    })
  }
}
