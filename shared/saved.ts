import { ALL_MODE_GROUPS } from './modes'
import type {
  Journey,
  JourneyLeg,
  JourneyStop,
  ModeGroup,
  SavedJourney,
  SavedRemoval,
  SavedSearch,
  SavedSearchPlace,
  SavedState,
} from './types'
import { MAX_VIA_STAY, MAX_VIAS } from './via'

/*
 * Saved connections ("Verbindung merken") and saved searches. The app keeps
 * them on the device; signed in, the account keeps them too, so every device
 * of the account shows the same lists. Both sides merge what they know with
 * `mergeSaved`: the later of saving and removing wins, the freshest journey
 * data wins, and it does not matter in which order or how often devices sync.
 */

export const SAVED = {
  /** how long a connection stays after its arrival */
  keepSeconds: 24 * 60 * 60,
  /** saved connections per account (or device); the ones saved longest ago go first */
  maxSaved: 30,
  /** removals remembered, so a device that was offline drops them as well */
  maxRemoved: 100,
  /** one saved connection as JSON; bigger ones are not kept */
  maxEntryChars: 30_000,
  /** longest key: departure, arrival and the trip ids */
  maxKeyChars: 4_000,
  /** POST /api/me/saved */
  maxBodyChars: 2_000_000,
  /** saved searches per account (or device); the ones saved longest ago go first */
  maxSearches: 20,
  /** one saved search as JSON; bigger ones are not kept */
  maxSearchChars: 6_000,
  /** how long the removal of a search is remembered (searches themselves do not expire) */
  searchRemovalSeconds: 90 * 24 * 60 * 60,
} as const

export const EMPTY_SAVED: SavedState = { saved: [], removed: [], searches: [], removedSearches: [] }

/** Stable while delays change: planned times and the trips ridden. */
export const savedKey = (j: Journey) =>
  `${j.scheduledDep}|${j.scheduledArr}|${j.legs.map((l) => (l.kind === 'transit' ? l.tripId : 'walk')).join(',')}`

/** The later of planned and expected arrival. */
const arrival = (j: Journey) => Math.max(j.arr, j.scheduledArr)

/** When a saved connection disappears: a day after its (possibly late) arrival. */
export const savedExpiresAt = (s: SavedJourney) => arrival(s.journey) + SAVED.keepSeconds

/** How long a removal is remembered: another day past the connection's own end, in case a device knows a later arrival. */
export const removalUntil = (j: Journey) => arrival(j) + 2 * SAVED.keepSeconds

/** The same route counts as the same saved search, whatever the stays at the via stops. */
export const savedSearchKey = (s: { from: { id: string }; to: { id: string }; via?: { place: { id: string } }[] }) =>
  [s.from.id, ...(s.via ?? []).map((v) => v.place.id), s.to.id].join('>')

/** How long the removal of a saved search is remembered. */
export const searchRemovalUntil = (removedAt: number) => removedAt + SAVED.searchRemovalSeconds

/**
 * A place as a saved search keeps it, always in the same shape. The user's own
 * position is kept without coordinates: it is located again for every search,
 * and where the user stood does not go to the account.
 */
export function savedSearchPlace(p: SavedSearchPlace): SavedSearchPlace {
  if (p.mine) return { id: p.id, name: p.name, type: p.type, lat: 0, lon: 0, area: null, mine: true }
  return { id: p.id, name: p.name, type: p.type, lat: p.lat, lon: p.lon, area: p.area }
}

/** Removals of both sides; the later removal and the longer keep win. */
function mergeRemovals(a: readonly SavedRemoval[], b: readonly SavedRemoval[]): Map<string, SavedRemoval> {
  const removals = new Map<string, SavedRemoval>()
  for (const r of [...a, ...b]) {
    const had = removals.get(r.key)
    removals.set(r.key, had ? { key: r.key, removedAt: Math.max(had.removedAt, r.removedAt), until: Math.max(had.until, r.until) } : r)
  }
  return removals
}

const keptRemovals = (removals: Map<string, SavedRemoval>, now: number) =>
  [...removals.values()]
    .filter((r) => r.until > now)
    .sort((x, y) => y.removedAt - x.removedAt)
    .slice(0, SAVED.maxRemoved)

/**
 * Saved searches of both sides: the later save of a route wins (with its
 * stays), a later removal takes it away. Sorted in the order they were saved.
 */
function mergeSearches(a: SavedState, b: SavedState, now: number): Pick<SavedState, 'searches' | 'removedSearches'> {
  // a state stored before there were saved searches has neither list
  const removals = mergeRemovals(a.removedSearches ?? [], b.removedSearches ?? [])
  const entries = new Map<string, SavedSearch>()
  for (const s of [...(a.searches ?? []), ...(b.searches ?? [])]) {
    const had = entries.get(s.key)
    // the same moment on two devices: any fixed choice, so both sides end up alike
    const later = !had || s.savedAt > had.savedAt || (s.savedAt === had.savedAt && JSON.stringify(s) > JSON.stringify(had))
    if (later) entries.set(s.key, s)
  }

  const searches: SavedSearch[] = []
  for (const s of entries.values()) {
    const removal = removals.get(s.key)
    if (removal && removal.removedAt >= s.savedAt) continue
    // saved again after the removal: the removal is over
    removals.delete(s.key)
    searches.push(s)
  }

  return {
    searches: searches
      .sort((x, y) => y.savedAt - x.savedAt)
      .slice(0, SAVED.maxSearches)
      .sort((x, y) => x.savedAt - y.savedAt || (x.key < y.key ? -1 : 1)),
    removedSearches: keptRemovals(removals, now),
  }
}

/**
 * Merges two states (e.g. the account's and a device's). Expired connections
 * and removals fall out, the rest is sorted by departure; saved searches stay
 * in the order they were saved.
 */
export function mergeSaved(a: SavedState, b: SavedState, now: number): SavedState {
  const removals = mergeRemovals(a.removed, b.removed)

  const entries = new Map<string, SavedJourney>()
  for (const s of [...a.saved, ...b.saved]) {
    const had = entries.get(s.key)
    if (!had) {
      entries.set(s.key, s)
      continue
    }
    const latest = s.savedAt > had.savedAt ? s : had
    const freshest = s.updatedAt > had.updatedAt ? s : had
    entries.set(s.key, { ...latest, journey: freshest.journey, updatedAt: freshest.updatedAt })
  }

  const saved: SavedJourney[] = []
  for (const s of entries.values()) {
    const removal = removals.get(s.key)
    if (removal && removal.removedAt >= s.savedAt) continue
    // saved again after the removal: the removal is over
    removals.delete(s.key)
    if (savedExpiresAt(s) > now) saved.push(s)
  }

  return {
    saved: saved
      .sort((x, y) => y.savedAt - x.savedAt)
      .slice(0, SAVED.maxSaved)
      .sort((x, y) => x.journey.scheduledDep - y.journey.scheduledDep || (x.key < y.key ? -1 : 1)),
    removed: keptRemovals(removals, now),
    ...mergeSearches(a, b, now),
  }
}

/* ---- checking what comes from elsewhere (the other side, or the device's storage) ---- */

class Invalid extends Error {}
const fail = (): never => {
  throw new Invalid()
}
const record = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : fail())
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : fail())
const numOrNull = (v: unknown) => (v == null ? null : num(v))
const text = (v: unknown, max = 500) => (typeof v === 'string' && v.length <= max ? v : fail())
const textOrNull = (v: unknown, max = 500) => (v == null ? null : text(v, max))
const flag = (v: unknown) => (v == null ? false : typeof v === 'boolean' ? v : fail())
const list = (v: unknown, max: number) => (Array.isArray(v) && v.length <= max ? (v as unknown[]) : fail())

function cleanStop(raw: unknown): JourneyStop {
  const s = record(raw)
  const id = textOrNull(s.id, 300)
  return {
    // only where it is known, so older data keeps its shape
    ...(id !== null ? { id } : {}),
    name: text(s.name),
    time: numOrNull(s.time),
    scheduled: numOrNull(s.scheduled),
    track: textOrNull(s.track, 100),
    trackChanged: flag(s.trackChanged),
    cancelled: flag(s.cancelled),
  }
}

function cleanLeg(raw: unknown): JourneyLeg {
  const l = record(raw)
  if (l.kind === 'walk') {
    return { kind: 'walk', from: textOrNull(l.from), to: textOrNull(l.to), dep: num(l.dep), arr: num(l.arr), distance: numOrNull(l.distance) }
  }
  if (l.kind !== 'transit') fail()
  const mode = ALL_MODE_GROUPS.includes(l.mode as ModeGroup) ? (l.mode as ModeGroup) : fail()
  return {
    kind: 'transit',
    tripId: text(l.tripId),
    line: text(l.line, 100),
    mode,
    headsign: textOrNull(l.headsign),
    operator: textOrNull(l.operator),
    realtime: flag(l.realtime),
    cancelled: flag(l.cancelled),
    from: cleanStop(l.from),
    to: cleanStop(l.to),
    intermediate: list(l.intermediate ?? [], 300).map(cleanStop),
    runStart: numOrNull(l.runStart),
    runEnd: numOrNull(l.runEnd),
  }
}

function readJourney(raw: unknown): Journey {
  const j = record(raw)
  const legs = list(j.legs, 30).map(cleanLeg)
  if (!legs.length) fail()
  return {
    dep: num(j.dep),
    arr: num(j.arr),
    scheduledDep: num(j.scheduledDep),
    scheduledArr: num(j.scheduledArr),
    transfers: Math.max(0, Math.round(num(j.transfers))),
    legs,
  }
}

/** Null on anything that is not a journey. */
const attempt = <T>(read: () => T): T | null => {
  try {
    return read()
  } catch (e) {
    if (e instanceof Invalid) return null
    throw e
  }
}

/** A journey with only the fields it may have, always in the same shape (so two can be compared as JSON); null if broken. */
export const cleanJourney = (raw: unknown): Journey | null => attempt(() => readJourney(raw))

function cleanEntry(raw: unknown): SavedJourney | null {
  return attempt(() => {
    const s = record(raw)
    const journey = readJourney(s.journey)
    const savedAt = num(s.savedAt)
    const entry: SavedJourney = {
      // worked out again rather than taken as sent
      key: savedKey(journey),
      journey,
      fromLabel: text(s.fromLabel),
      toLabel: text(s.toLabel),
      via: list(s.via ?? [], 5).map((v) => text(v)),
      savedAt,
      // stored before there was sync: as old as the save
      updatedAt: s.updatedAt == null ? savedAt : num(s.updatedAt),
    }
    return entry.key.length <= SAVED.maxKeyChars && JSON.stringify(entry).length <= SAVED.maxEntryChars ? entry : null
  })
}

function cleanPlace(raw: unknown): SavedSearchPlace {
  const p = record(raw)
  const type = p.type === 'STOP' || p.type === 'ADDRESS' || p.type === 'PLACE' ? p.type : fail()
  return savedSearchPlace({
    id: text(p.id, 300),
    name: text(p.name),
    type,
    lat: num(p.lat),
    lon: num(p.lon),
    area: textOrNull(p.area),
    mine: flag(p.mine),
  })
}

function cleanSearch(raw: unknown): SavedSearch | null {
  return attempt(() => {
    const s = record(raw)
    const from = cleanPlace(s.from)
    const to = cleanPlace(s.to)
    const via = list(s.via ?? [], MAX_VIAS).map((v) => {
      const r = record(v)
      const stay = Math.round(num(r.stay))
      return { place: cleanPlace(r.place), stay: stay >= 0 && stay <= MAX_VIA_STAY ? stay : fail() }
    })
    // worked out again rather than taken as sent
    const entry: SavedSearch = { key: savedSearchKey({ from, to, via }), from, to, via, savedAt: num(s.savedAt) }
    return entry.key.length <= SAVED.maxKeyChars && JSON.stringify(entry).length <= SAVED.maxSearchChars ? entry : null
  })
}

function cleanRemoval(raw: unknown): SavedRemoval | null {
  return attempt(() => {
    const r = record(raw)
    return { key: text(r.key, SAVED.maxKeyChars), removedAt: num(r.removedAt), until: num(r.until) }
  })
}

/**
 * Takes only what a state may hold, field by field; broken entries are left
 * out. Also reads the plain list the app stored before there was sync.
 * Null if it is no state at all.
 */
export function cleanSavedState(raw: unknown): SavedState | null {
  if (Array.isArray(raw)) return cleanSavedState({ saved: raw, removed: [] })
  if (!raw || typeof raw !== 'object') return null
  const { saved, removed, searches, removedSearches } = raw as Record<string, unknown>
  if (!Array.isArray(saved) || !Array.isArray(removed)) return null
  // missing in what was stored or sent before there were saved searches
  const optional = (v: unknown) => (v == null ? [] : Array.isArray(v) ? v : null)
  const searchList = optional(searches)
  const searchRemovals = optional(removedSearches)
  if (!searchList || !searchRemovals) return null
  // more than this would not be kept anyway
  const take = <T>(items: unknown[], max: number, clean: (v: unknown) => T | null) =>
    items.slice(0, max * 2).flatMap((v) => clean(v) ?? [])
  return {
    saved: take(saved, SAVED.maxSaved, cleanEntry),
    removed: take(removed, SAVED.maxRemoved, cleanRemoval),
    searches: take(searchList, SAVED.maxSearches, cleanSearch),
    removedSearches: take(searchRemovals, SAVED.maxRemoved, cleanRemoval),
  }
}
