import { delayLine, delaySlot, MIN_MEASUREMENTS, PUNCTUAL_SECONDS } from '../../shared/delays'
import { districtOfStop } from '../../shared/districts'
import { splitLineName } from '../../shared/lineName'
import {
  addTally,
  CELL_FIELDS,
  cellsAround,
  count,
  daysBefore,
  emptyTallies,
  filterGroups,
  FULL_FIELDS,
  PERIOD_DAYS,
  pick,
  STAT_DAYS_KEPT,
  STAT_GROUPS,
  statCell,
  statDay,
  statGroup,
  TALLY_FIELDS,
  type GermanyStats,
  type HeatCell,
  type HeatStats,
  type LateVehicle,
  type LineDelay,
  type LineStats,
  type StatFilter,
  type StatGroup,
  type StatPeriod,
} from '../../shared/stats'
import type { ModeGroup } from '../../shared/types'
import type { DelayStorage } from './delays'
import type { UpPlace } from './upstream'

/*
 * Statistics about the delays in all of Germany (the statistics tab): counted
 * from the same sweeps as the usual delays of the lines (delays.ts), but day by
 * day and by district, map cell and hour. The last sweep is kept on its own,
 * with the vehicles that were latest.
 */

/** One vehicle of a sweep, with realtime data and a plausible delay. */
export interface Measured {
  trip: string
  mode: ModeGroup
  /** as the feed writes it */
  name: string
  from: UpPlace
  to: UpPlace
  /** seconds, early is negative */
  delay: number
  /** epoch seconds it is due at `to` */
  due: number
  /** from a German feed: it is in Germany even where no stop says so */
  german: boolean
}

type Counts = Record<string, number>
/** cell → how often a stop in it was in which district: tells the district where a stop does not say it itself */
type Where = Record<string, Counts>
/** measurements, sum of the delays, at least 6 min late, the most one was late */
type LineTally = [count: number, sum: number, late: number, max: number]
interface LineCount {
  mode: ModeGroup
  line: string
  /** by district: lines of the same name in different parts of the country are told apart later */
  in: Record<string, LineTally>
}
type Lines = Record<string, LineCount>
/** line → pairs of districts ("05315>05334") it runs between → the last day that was seen */
type Links = Record<string, Record<string, string>>

/** What one sweep found, or a whole day. */
interface DayCount {
  totals: number[]
  /** hour of the day → tallies */
  hours: Record<number, number[]>
  districts: Record<string, number[]>
}
interface Found extends DayCount {
  cells: Record<string, number[]>
  lines: Partial<Record<StatGroup, Lines>>
  links: Partial<Record<StatGroup, Links>>
  latest: Partial<Record<StatGroup, LateVehicle[]>>
}
/** A cell with its district and one CELL_FIELDS tally per group: what is left of it for a filter becomes a HeatCell. */
type RawCell = { cell: string; district: string; tallies: number[] }
interface Snapshot extends Pick<Found, 'totals' | 'districts' | 'latest'> {
  at: number
  cells: RawCell[]
}

/** The most late vehicles that are kept per group. */
const LATEST = 100
/** Trains and coaches with a number of their own: the same name is the same run, wherever it is. */
const NATIONWIDE: ReadonlySet<StatGroup> = new Set(['longdistance', 'coach'])

const mainOf = (counts: Counts | undefined): string | null => {
  let best: string | null = null
  for (const key in counts) if (best === null || counts[key] > counts[best]) best = key
  return best
}

/** Takes in the vehicles of one sweep. */
export class StatsSweep {
  readonly where: Where = {}
  private measured: Measured[] = []

  /** Every stop a vehicle comes from or goes to, also those without realtime data: they tell the districts of the cells. */
  see(stop: UpPlace) {
    const district = districtOfStop(stop.stopId)
    if (!district) return
    const counts = (this.where[statCell(stop.lat, stop.lon)] ??= {})
    counts[district] = (counts[district] ?? 0) + 1
  }

  add(m: Measured) {
    this.measured.push(m)
  }

  /** `known`: districts of the cells from the sweeps before, with those of this one. */
  finish(at: number, known: Where): Found {
    const found: Found = { totals: emptyTallies(FULL_FIELDS), hours: {}, districts: {}, cells: {}, lines: {}, links: {}, latest: {} }
    const hour = (found.hours[delaySlot(at) % 24] = emptyTallies(TALLY_FIELDS))
    const day = statDay(at)

    const locate = (stop: UpPlace, german: boolean): string | null => {
      const own = districtOfStop(stop.stopId)
      if (own) return own
      const cell = statCell(stop.lat, stop.lon)
      const here = mainOf(known[cell])
      if (here || !german) return here
      for (const near of cellsAround(cell)) {
        const district = mainOf(known[near])
        if (district) return district
      }
      return null
    }

    for (const m of this.measured) {
      const group = statGroup(m.mode)
      const key = delayLine(m.mode, m.name)
      const district = group && key && locate(m.to, m.german)
      if (!group || !key || !district) continue
      const index = STAT_GROUPS.indexOf(group)

      count(found.totals, index * FULL_FIELDS, FULL_FIELDS, m.delay)
      count(hour, index * TALLY_FIELDS, TALLY_FIELDS, m.delay)
      count((found.districts[district] ??= emptyTallies(TALLY_FIELDS)), index * TALLY_FIELDS, TALLY_FIELDS, m.delay)
      count((found.cells[statCell(m.to.lat, m.to.lon)] ??= emptyTallies(CELL_FIELDS)), index * CELL_FIELDS, CELL_FIELDS, m.delay)

      const line = splitLineName(m.name.trim()).line
      if (m.delay >= 60) {
        ;(found.latest[group] ??= []).push({ id: m.trip, mode: m.mode, line, delay: m.delay, next: m.to.name, district })
      }
      // buses are not ranked by line
      if (group === 'bus') continue
      const late = Math.max(0, m.delay)
      const one: LineTally = [1, late, late >= PUNCTUAL_SECONDS ? 1 : 0, late]
      addLine((found.lines[group] ??= {}), key, { mode: m.mode, line, in: { [district]: one } })
      if (NATIONWIDE.has(group)) continue
      const start = locate(m.from, m.german)
      if (start && start !== district) {
        const links = ((found.links[group] ??= {})[key] ??= {})
        links[start < district ? `${start}>${district}` : `${district}>${start}`] = day
      }
    }

    for (const group of STAT_GROUPS) if (found.latest[group]) found.latest[group] = latestOf(found.latest[group])
    return found
  }
}

/** The latest first. Coupled trains (and night trains sold as an IC as well) are in the feed twice: one of them is enough. */
function latestOf(vehicles: LateVehicle[]): LateVehicle[] {
  const seen = new Set<string>()
  return vehicles
    .sort((a, b) => b.delay - a.delay || (a.line < b.line ? 1 : -1))
    .filter((v) => {
      const run = `${v.mode}|${v.next}|${v.delay}`
      if (v.mode === 'longdistance' && seen.has(run)) return false
      seen.add(run)
      return true
    })
    .slice(0, LATEST)
}

function addLine(into: Lines, key: string, more: LineCount) {
  const known = into[key]
  if (!known) {
    into[key] = { ...more, in: { ...more.in } }
    return
  }
  for (const district in more.in) {
    const a = known.in[district]
    const b = more.in[district]
    known.in[district] = a ? [a[0] + b[0], a[1] + b[1], a[2] + b[2], Math.max(a[3], b[3])] : b
  }
}

function addTallies(into: Record<string, number[]>, more: Record<string, number[]>) {
  for (const key in more) {
    if (into[key]) addTally(into[key], more[key])
    else into[key] = [...more[key]]
  }
}

/* ---- keeping them ---- */

const KEYS = {
  since: 'stats:since',
  /** the last sweep */
  now: 'stats:now',
  where: 'stats:where',
  links: (group: StatGroup) => `stats:links:${group}`,
  day: (day: string) => `stats:day:${day}`,
  cells: (day: string) => `stats:cells:${day}`,
  lines: (group: StatGroup, day: string) => `stats:lines:${group}:${day}`,
}
/** Kinds of keys that end with their day. */
const DAILY = ['stats:day:', 'stats:cells:', ...STAT_GROUPS.map((g) => `stats:lines:${g}:`)]

/** Days read at once: lines of a day are a few hundred KB. */
const DAY_BATCH = 10
/** How long a link of a line counts without being seen again: longer than any period, shorter than a timetable. */
const LINK_DAYS = 45
/** With boxes missing (the upstream was busy), the last full sweep stays the latest one for this long. */
const FULL_SWEEP_SECONDS = 25 * 60

export class StatsStore {
  constructor(private storage: DelayStorage) {}

  /** Counts a sweep; `complete`: no part of Germany is missing in it. */
  async add(sweep: StatsSweep, at: number, complete: boolean): Promise<void> {
    const day = statDay(at)
    await this.storage.transaction(async () => {
      const where = (await this.storage.get<Where>(KEYS.where)) ?? {}
      for (const cell in sweep.where) addCounts((where[cell] ??= {}), sweep.where[cell])
      const found = sweep.finish(at, where)
      if (!found.totals.some((n) => n > 0)) return

      const entries: Record<string, unknown> = { [KEYS.where]: where }
      const known = await this.storage.get<unknown>([KEYS.since, KEYS.now, KEYS.day(day), KEYS.cells(day)])
      if (!known.has(KEYS.since)) entries[KEYS.since] = Math.floor(at)

      const last = known.get(KEYS.now) as Snapshot | undefined
      if (complete || !last || at - last.at > FULL_SWEEP_SECONDS) {
        const { totals, districts, latest } = found
        entries[KEYS.now] = { at: Math.floor(at), totals, districts, latest, cells: rawCells(found.cells, where) } satisfies Snapshot
      }

      const today = (known.get(KEYS.day(day)) as DayCount | undefined) ?? { totals: emptyTallies(FULL_FIELDS), hours: {}, districts: {} }
      addTally(today.totals, found.totals)
      addTallies(today.hours, found.hours)
      addTallies(today.districts, found.districts)
      entries[KEYS.day(day)] = today

      const cells = (known.get(KEYS.cells(day)) as Record<string, number[]> | undefined) ?? {}
      addTallies(cells, found.cells)
      entries[KEYS.cells(day)] = cells

      for (const group of STAT_GROUPS) {
        const seen = found.lines[group]
        if (!seen) continue
        const lines = (await this.storage.get<Lines>(KEYS.lines(group, day))) ?? {}
        for (const key in seen) addLine(lines, key, seen[key])
        entries[KEYS.lines(group, day)] = lines

        const links = found.links[group]
        if (!links) continue
        const all = (await this.storage.get<Links>(KEYS.links(group))) ?? {}
        for (const key in links) Object.assign((all[key] ??= {}), links[key])
        entries[KEYS.links(group)] = withoutOldLinks(all, daysBefore(day, LINK_DAYS))
      }
      await this.storage.put(entries)
    })
    await this.forget(daysBefore(day, STAT_DAYS_KEPT))
  }

  /** Drops everything counted before `day`. */
  private async forget(day: string) {
    for (const prefix of DAILY) {
      // sorted by day; a day at a time is all there ever is to drop
      const oldest = await this.storage.list({ prefix, limit: 3 })
      const old = [...oldest.keys()].filter((key) => key.slice(prefix.length) < day)
      if (old.length) await this.storage.delete(old)
    }
  }

  /** What `keyOf` names for each day of a period that has it, oldest first. */
  private async *days<T>(period: StatPeriod, now: number, keyOf: (day: string) => string): AsyncGenerator<[day: string, T]> {
    const today = statDay(now)
    const days = Array.from({ length: PERIOD_DAYS[period] }, (_, i) => daysBefore(today, PERIOD_DAYS[period] - 1 - i))
    for (let i = 0; i < days.length; i += DAY_BATCH) {
      const batch = days.slice(i, i + DAY_BATCH)
      const found = await this.storage.get<T>(batch.map(keyOf))
      for (const day of batch) {
        const value = found.get(keyOf(day))
        if (value) yield [day, value]
      }
    }
  }

  async germany(period: StatPeriod, now: number): Promise<GermanyStats> {
    const [last, since] = [await this.storage.get<Snapshot>(KEYS.now), await this.storage.get<number>(KEYS.since)]
    const out: GermanyStats = {
      period,
      at: last?.at ?? null,
      since: since ?? null,
      totals: emptyTallies(FULL_FIELDS),
      hours: [],
      days: [],
      districts: {},
    }
    if (period === 'now') return last ? { ...out, totals: last.totals, districts: last.districts } : out

    out.hours = Array.from({ length: 24 }, () => emptyTallies(TALLY_FIELDS))
    for await (const [day, found] of this.days<DayCount>(period, now, KEYS.day)) {
      addTally(out.totals, found.totals)
      for (const hour in found.hours) addTally(out.hours[Number(hour)], found.hours[hour])
      addTallies(out.districts, found.districts)
      out.days.push({ day, tallies: STAT_GROUPS.flatMap((_, i) => found.totals.slice(i * FULL_FIELDS, i * FULL_FIELDS + TALLY_FIELDS)) })
    }
    return out
  }

  async map(period: StatPeriod, filter: StatFilter, now: number): Promise<HeatStats> {
    let cells: RawCell[] = []
    if (period === 'now') {
      cells = (await this.storage.get<Snapshot>(KEYS.now))?.cells ?? []
    } else {
      const sum: Record<string, number[]> = {}
      for await (const [, found] of this.days<Record<string, number[]>>(period, now, KEYS.cells)) addTallies(sum, found)
      cells = rawCells(sum, (await this.storage.get<Where>(KEYS.where)) ?? {})
    }
    return { cells: filterCells(cells, filter) }
  }

  async lines(period: StatPeriod, filter: StatFilter, now: number): Promise<LineStats> {
    const groups = filterGroups(filter)
    if (period === 'now') {
      const latest = (await this.storage.get<Snapshot>(KEYS.now))?.latest ?? {}
      return { lines: null, vehicles: groups.flatMap((g) => latest[g] ?? []).sort((a, b) => b.delay - a.delay).slice(0, LATEST) }
    }
    const lines: LineDelay[] = []
    for (const group of groups) {
      const sum: Lines = {}
      let days = 0
      for await (const [, found] of this.days<Lines>(period, now, (day) => KEYS.lines(group, day))) {
        days++
        for (const key in found) addLine(sum, key, found[key])
      }
      const links = NATIONWIDE.has(group) ? null : ((await this.storage.get<Links>(KEYS.links(group))) ?? {})
      const enough = MIN_MEASUREMENTS * Math.min(days, 5)
      for (const key in sum) {
        for (const line of linesOf(sum[key], links && (links[key] ?? {}))) if (line.count >= enough) lines.push(line)
      }
    }
    return { lines, vehicles: null }
  }
}

function addCounts(into: Counts, more: Counts) {
  for (const key in more) into[key] = (into[key] ?? 0) + more[key]
}

function withoutOldLinks(links: Links, before: string): Links {
  for (const key in links) {
    for (const pair in links[key]) if (links[key][pair] < before) delete links[key][pair]
    if (Object.keys(links[key]).length === 0) delete links[key]
  }
  return links
}

function rawCells(cells: Record<string, number[]>, where: Where): RawCell[] {
  return Object.entries(cells).map(([cell, tallies]) => ({
    cell,
    district: mainOf(where[cell]) ?? cellsAround(cell).map((c) => mainOf(where[c])).find((d) => d) ?? '',
    tallies,
  }))
}

function filterCells(cells: readonly RawCell[], filter: StatFilter): HeatCell[] {
  const out: HeatCell[] = []
  for (const { cell, district, tallies } of cells) {
    const [n, sum] = pick(tallies, filter, CELL_FIELDS)
    if (n > 0) out.push([cell, district, n, Math.round(sum / n)])
  }
  return out
}

/**
 * The lines behind one name: there is an RE 1 in half of the states. Districts
 * belong to the same line when its vehicles were seen going from one to the
 * other. `links` null: it is one line, wherever it was seen.
 */
export function linesOf(line: LineCount, links: Record<string, string> | null): LineDelay[] {
  const districts = Object.keys(line.in)
  const parent = new Map<string, string>()
  const root = (d: string): string => {
    const up = parent.get(d) ?? d
    return up === d ? d : root(up)
  }
  if (links) {
    for (const pair in links) {
      const [a, b] = pair.split('>')
      parent.set(root(a), root(b))
    }
  } else {
    for (const d of districts) parent.set(root(d), root(districts[0]))
  }
  const groups = new Map<string, string[]>()
  for (const d of districts) {
    const r = root(d)
    const same = groups.get(r)
    if (same) same.push(d)
    else groups.set(r, [d])
  }
  return [...groups.values()].map((members) => {
    let n = 0
    let sum = 0
    let late = 0
    let max = 0
    for (const d of members) {
      const t = line.in[d]
      n += t[0]
      sum += t[1]
      late += t[2]
      max = Math.max(max, t[3])
    }
    const places = members.sort((a, b) => line.in[b][0] - line.in[a][0]).slice(0, 3)
    return { mode: line.mode, line: line.line, places, count: n, avg: Math.round(sum / n), punctual: Math.round((1 - late / n) * 1000) / 1000, max }
  })
}
