/**
 * Minimal client for the DB Timetables API (DB API Marketplace), the source of
 * the tracks of trains at DB stations that Transitous does not know: in the
 * German timetable (DELFI) only DB Fernverkehr comes with tracks, regional
 * trains and S-Bahn do not.
 *
 * The API answers in XML, per station (EVA number): the planned stops of one
 * hour (`plan`, with the planned track `pp`) and every known change (`fchg`,
 * with a changed track `cp`). A stop has the same id in both.
 * Docs: https://developers.deutschebahn.com/db-api-marketplace/apis/product/timetables
 */

const BASE = 'https://apis.deutschebahn.com/db-api-marketplace/apis/timetables/v1'

/** One arrival or departure of a stop: planned time (YYMMDDHHmm, German time) and tracks. */
export interface IrisEvent {
  pt?: string
  pp?: string
  cp?: string
}

/** A train at a station, as in the `s` elements of the API. */
export interface IrisStop {
  id: string
  /** train number, e.g. "28514" */
  number?: string
  /** category, e.g. "RE" or "S" */
  category?: string
  ar?: IrisEvent
  dp?: IrisEvent
}

/* ---- XML ---- */

const TAG = /<(\/?)([A-Za-z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g
const ATTR = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
const ENTITY = /&(?:#(\d+)|#x([0-9a-fA-F]+)|(amp|lt|gt|quot|apos));/g
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decode(v: string): string {
  if (!v.includes('&')) return v
  return v.replace(ENTITY, (m, dec?: string, hex?: string, name?: string) => {
    if (name) return NAMED[name]
    const code = dec ? Number(dec) : parseInt(hex!, 16)
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : m
  })
}

function attributes(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of raw.matchAll(ATTR)) out[m[1]] = decode(m[2] ?? m[3] ?? '')
  return out
}

const text = (v: string | undefined) => {
  const t = v?.trim()
  return t ? t : undefined
}

function toEvent(a: Record<string, string>): IrisEvent {
  return { pt: text(a.pt), pp: text(a.pp), cp: text(a.cp) }
}

/**
 * The stops of a `plan` or `fchg` answer. Messages (`m`) and the other parts
 * are skipped; a stop without an id is dropped.
 */
export function parseTimetable(xml: string): IrisStop[] {
  const stops: IrisStop[] = []
  let current: IrisStop | null = null
  for (const m of xml.matchAll(TAG)) {
    const closing = m[1] === '/'
    const name = m[2]
    if (name === 's') {
      if (closing) {
        if (current?.id) stops.push(current)
        current = null
        continue
      }
      current = { id: attributes(m[3]).id ?? '' }
      if (m[4] === '/') {
        if (current.id) stops.push(current)
        current = null
      }
      continue
    }
    if (!current || closing) continue
    if (name === 'tl') {
      const a = attributes(m[3])
      current.number = text(a.n)
      current.category = text(a.c)
    } else if (name === 'ar' || name === 'dp') {
      // keep what an earlier element of the same kind said (there is only one per stop)
      current[name] = { ...current[name], ...stripUndefined(toEvent(attributes(m[3]))) }
    }
  }
  return stops
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}

/* ---- German time ---- */

const berlin = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Berlin',
  year: '2-digit',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** A moment as the API writes it: YYMMDDHHmm in German time. */
export function berlinStamp(epochSeconds: number): string {
  const p: Record<string, string> = {}
  for (const part of berlin.formatToParts(new Date(epochSeconds * 1000))) p[part.type] = part.value
  return `${p.year}${p.month}${p.day}${p.hour}${p.minute}`
}

/* ---- client ---- */

export class TimetablesError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

/*
 * The free plan allows 60 calls a minute. Per isolate we stay below that, run a
 * few at a time and stop for a while after a 429 (other isolates count too).
 */
const MAX_CONCURRENT = 4
const MAX_CALLS_PER_MINUTE = 40
const DEFAULT_COOLDOWN_SECONDS = 60
const MAX_QUEUE_WAIT_MS = 3_000
const TIMEOUT_MS = 4_000
const SLOT_EXPIRY_MS = 10_000

let cooldownUntil = 0
const recentCalls: number[] = []
const slots = new Set<{ since: number }>()
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function freeSlots(now: number): number {
  for (const s of slots) if (now - s.since > SLOT_EXPIRY_MS) slots.delete(s)
  return MAX_CONCURRENT - slots.size
}

/** Takes one call from this minute's budget; false when it is used up. */
function takeBudget(now: number): boolean {
  while (recentCalls.length && now - recentCalls[0] > 60_000) recentCalls.shift()
  if (recentCalls.length >= MAX_CALLS_PER_MINUTE) return false
  recentCalls.push(now)
  return true
}

/** For tests. */
export function resetTimetablesState() {
  cooldownUntil = 0
  recentCalls.length = 0
  slots.clear()
}

export interface TimetablesAuth {
  clientId: string
  apiKey: string
}

/** The credentials from the worker's secrets; null (no tracks from DB) without them. */
export function timetablesAuth(env: { DB_CLIENT_ID?: string; DB_API_KEY?: string }): TimetablesAuth | null {
  const clientId = env.DB_CLIENT_ID?.trim()
  const apiKey = env.DB_API_KEY?.trim()
  return clientId && apiKey ? { clientId, apiKey } : null
}

export class Timetables {
  constructor(
    private auth: TimetablesAuth,
    private fetcher: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  private async get(path: string): Promise<string> {
    if (Date.now() < cooldownUntil) throw new TimetablesError(429, 'cooling down')
    const deadline = Date.now() + MAX_QUEUE_WAIT_MS
    while (freeSlots(Date.now()) <= 0) {
      if (Date.now() > deadline) throw new TimetablesError(429, 'busy')
      await sleep(30 + Math.random() * 40)
    }
    if (!takeBudget(Date.now())) throw new TimetablesError(429, 'budget used up')
    const slot = { since: Date.now() }
    slots.add(slot)
    try {
      const res = await this.fetcher(`${BASE}${path}`, {
        headers: { 'DB-Client-ID': this.auth.clientId, 'DB-Api-Key': this.auth.apiKey, Accept: 'application/xml' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 600) : DEFAULT_COOLDOWN_SECONDS
        cooldownUntil = Date.now() + seconds * 1000
        await res.body?.cancel()
        throw new TimetablesError(429, 'rate limited')
      }
      if (!res.ok) {
        await res.body?.cancel()
        throw new TimetablesError(res.status, `timetables ${res.status}`)
      }
      return await res.text()
    } finally {
      slots.delete(slot)
    }
  }

  /** Planned stops at a station in one hour; `date` is YYMMDD, `hour` HH (German time). */
  async plan(eva: string, date: string, hour: string): Promise<IrisStop[]> {
    try {
      return parseTimetable(await this.get(`/plan/${eva}/${date}/${hour}`))
    } catch (e) {
      // no timetable for that hour (yet)
      if (e instanceof TimetablesError && e.status === 404) return []
      throw e
    }
  }

  /** Every known change at a station. */
  async changes(eva: string): Promise<IrisStop[]> {
    try {
      return parseTimetable(await this.get(`/fchg/${eva}`))
    } catch (e) {
      if (e instanceof TimetablesError && e.status === 404) return []
      throw e
    }
  }
}
