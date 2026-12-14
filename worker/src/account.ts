import { ACCOUNT, levelFor, pointsFor } from '../../shared/account'
import { cleanName } from '../../shared/chat'
import { ALL_MODE_GROUPS } from '../../shared/modes'
import { EMPTY_SAVED, mergeSaved } from '../../shared/saved'
import type { AccountView, ModeGroup, PictureSource, RideRecord, SavedState } from '../../shared/types'
import type { GoogleIdentity } from './google'

/*
 * One account per Google account, kept by a Durable Object (see accountObject.ts).
 * This is the logic, independent of the runtime: profile, sessions (signed-in
 * devices), the rides checked in while signed in and the points they brought,
 * and the connections saved in the planner (the same on every device).
 * Rides are stored by the (UTC) month they started in, one entry per month,
 * so a finished ride only rewrites its month and the history can grow for years.
 */

/** The part of a Durable Object's storage the account needs. */
export interface AccountStorage {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<unknown>
  deleteAll(): Promise<void>
}

interface AccountRecord {
  sub: string
  email: string | null
  googleName: string | null
  googlePicture: string | null
  name: string | null
  pictureSource: PictureSource
  /** bumped with every uploaded picture, so caches see a new URL */
  pictureVersion: number
  /** seconds of all finished rides that count for the points (the position was shared) */
  closedSeconds: number
  /** seconds on board of all finished rides, also without GPS; missing = as `closedSeconds` (older accounts) */
  boardSeconds?: number
  createdAt: number
  /** finished rides kept per month ("2026-12", UTC), see `rideKey` */
  rideMonths: Record<string, number>
  /** before the rides moved to entries per month: the newest 200, newest first */
  rides?: RideRecord[]
}

interface Session {
  /** SHA-256 of the secret; the secret itself only lives on the device */
  hash: string
  created: number
  used: number
}

/** The ride going on right now. */
interface OpenRide {
  id: string
  trip: string
  line: string
  mode: ModeGroup
  color: string | null
  headsign: string | null
  from: string | null
  to: string | null
  startedAt: number
  lastSeen: number
  seconds: number
  /** last report with a shared position; null = none yet (checked in without GPS) */
  lastShared: number | null
  /** the part of `seconds` that counts for the points: between reports with a shared position */
  pointSeconds: number
  depDelay: number | null
  arrDelay: number | null
  meters: number | null
}

/** What a check-in report tells about the ride (no position). */
export interface RideInfo {
  trip: string
  line: string
  mode: ModeGroup
  color: string | null
  headsign: string | null
  from: string | null
  to: string | null
  /** seconds late leaving the boarding stop / at the alighting stop, as the realtime data says right now */
  depDelay: number | null
  arrDelay: number | null
  /** meters along the route since the position was first shared */
  meters: number | null
}

/** How a signed-in person shows up in the chat. */
export interface ChatIdentity {
  name: string | null
  picture: string | null
  level: number
}

export interface StoredPicture {
  bytes: Uint8Array
  type: PictureType
  version: number
}

export type PictureType = 'image/jpeg' | 'image/png' | 'image/webp'

const KEYS = { account: 'account', sessions: 'sessions', ride: 'ride', picture: 'picture', saved: 'saved' } as const
/** `used` of a session is written at most this often */
const TOUCH_SECONDS = 24 * 3600

/** Month a ride is stored under: when it started, in UTC ("2026-12"). */
export function rideMonth(startedAt: number): string {
  const d = new Date(startedAt * 1000)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

const rideKey = (month: string) => `rides:${month}`

/** The month `months` before the one of `now` ("2026-12" minus 12 = "2025-12"). */
function monthBefore(now: number, months: number): string {
  const d = new Date(now * 1000)
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() - months
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}

/** Rides stored before delays and distances were known have none. */
const withDefaults = (r: RideRecord): RideRecord => ({ ...r, depDelay: r.depDelay ?? null, arrDelay: r.arrDelay ?? null, meters: r.meters ?? null })

export class AccountStore {
  /** undefined = not read from storage yet, null = no account */
  private account: AccountRecord | null | undefined
  private sessions: Session[] = []
  private ride: OpenRide | null = null
  /** rides of a month as read from storage, newest first */
  private months = new Map<string, RideRecord[]>()

  constructor(
    private storage: AccountStorage,
    /** public id of the account (the Durable Object id), used in picture URLs */
    private id: string,
  ) {}

  private async load(): Promise<AccountRecord | null> {
    if (this.account === undefined) {
      const [account, sessions, ride] = await Promise.all([
        this.storage.get<AccountRecord>(KEYS.account),
        this.storage.get<Session[]>(KEYS.sessions),
        this.storage.get<OpenRide>(KEYS.ride),
      ])
      // a request that came in at the same time may have been quicker
      if (this.account === undefined) {
        this.account = account ? { ...account, rideMonths: account.rideMonths ?? {} } : null
        this.sessions = sessions ?? []
        this.ride = ride ? openRideWithDefaults(ride) : null
        if (this.account?.rides) await this.moveRides()
      }
    }
    return this.account
  }

  /** Moves the rides of an account from before the entries per month into those. */
  private async moveRides(): Promise<void> {
    const a = this.account
    if (!a?.rides) return
    const byMonth = new Map<string, RideRecord[]>()
    for (const r of a.rides) {
      const month = rideMonth(r.startedAt)
      byMonth.set(month, [...(byMonth.get(month) ?? []), withDefaults(r)])
    }
    const rideMonths = { ...a.rideMonths }
    for (const [month, rides] of byMonth) {
      const all = [...rides, ...(await this.monthRides(month))].sort((x, y) => y.startedAt - x.startedAt)
      this.months.set(month, all)
      rideMonths[month] = all.length
      await this.storage.put(rideKey(month), all)
    }
    const moved: AccountRecord = { ...a, rideMonths }
    delete moved.rides
    this.account = moved
    await this.storage.put(KEYS.account, moved)
  }

  /** The finished rides of one month, newest first. */
  private async monthRides(month: string): Promise<RideRecord[]> {
    let rides = this.months.get(month)
    if (!rides) {
      rides = ((await this.storage.get<RideRecord[]>(rideKey(month))) ?? []).map(withDefaults)
      // another request may have read (or changed) it meanwhile
      rides = this.months.get(month) ?? rides
      this.months.set(month, rides)
    }
    return rides
  }

  /** Months with finished rides, newest first. */
  private rideMonthList(): string[] {
    return Object.keys(this.account?.rideMonths ?? {}).sort().reverse()
  }

  /** Signs in (creating the account the first time) and opens a new session; returns its secret. */
  async signIn(google: GoogleIdentity, nameHint: unknown, now: number): Promise<{ secret: string; account: AccountView }> {
    let account = await this.load()
    if (!account) {
      account = {
        sub: google.sub,
        email: google.email,
        googleName: google.name,
        googlePicture: google.picture,
        // a chat name chosen before signing in wins over the real name
        name: cleanName(nameHint) ?? cleanName(google.givenName) ?? cleanName(google.name),
        pictureSource: google.picture ? 'google' : 'none',
        pictureVersion: 0,
        closedSeconds: 0,
        boardSeconds: 0,
        createdAt: Math.round(now),
        rideMonths: {},
      }
    } else {
      account = { ...account, email: google.email, googleName: google.name, googlePicture: google.picture }
    }
    this.account = account

    const secret = newSecret()
    const fresh = this.sessions.filter((s) => now - s.used < ACCOUNT.sessionIdleSeconds)
    fresh.push({ hash: await sha256(secret), created: Math.round(now), used: Math.round(now) })
    fresh.sort((a, b) => b.used - a.used)
    this.sessions = fresh.slice(0, ACCOUNT.maxSessions)
    await this.storage.put(KEYS.account, account)
    await this.storage.put(KEYS.sessions, this.sessions)
    return { secret, account: await this.view() }
  }

  /**
   * Merges what a device knows about saved connections into the account's and
   * returns the result, which the device takes over. Call only after `authenticate`.
   */
  async syncSaved(theirs: SavedState, now: number): Promise<SavedState> {
    const ours = (await this.storage.get<SavedState>(KEYS.saved)) ?? EMPTY_SAVED
    const merged = mergeSaved(ours, theirs, now)
    if (JSON.stringify(merged) !== JSON.stringify(ours)) await this.storage.put(KEYS.saved, merged)
    return merged
  }

  /** Whether `secret` belongs to a live session of this account. */
  async authenticate(secret: string, now: number): Promise<boolean> {
    if (!(await this.load())) return false
    const hash = await sha256(secret)
    const session = this.sessions.find((s) => s.hash === hash)
    if (!session || now - session.used >= ACCOUNT.sessionIdleSeconds) return false
    if (now - session.used >= TOUCH_SECONDS) {
      session.used = Math.round(now)
      await this.storage.put(KEYS.sessions, this.sessions)
    }
    await this.settle(now)
    return true
  }

  /** Ends one session (signing out on one device). */
  async signOut(secret: string): Promise<void> {
    await this.load()
    const hash = await sha256(secret)
    const left = this.sessions.filter((s) => s.hash !== hash)
    if (left.length === this.sessions.length) return
    this.sessions = left
    await this.storage.put(KEYS.sessions, left)
  }

  /** Deletes everything: profile, picture, rides, saved connections, sessions. */
  async deleteAll(): Promise<void> {
    await this.storage.deleteAll()
    this.account = null
    this.sessions = []
    this.ride = null
    this.months.clear()
  }

  /** The own view of the account with the latest rides; call only after `authenticate` (which also closes a stale ride). */
  async view(): Promise<AccountView> {
    const a = this.account
    if (!a) throw new Error('no account')
    const rides = await this.rides(ACCOUNT.recentRides)
    const kept = Object.values(a.rideMonths).reduce((sum, n) => sum + n, 0)
    return {
      profile: {
        name: a.name,
        picture: this.pictureUrl(a),
        pictureSource: a.pictureSource,
        hasGooglePicture: !!a.googlePicture,
        email: a.email,
      },
      points: this.points(),
      rides,
      rideCount: kept + (this.ride ? 1 : 0),
      seconds: Math.round((a.boardSeconds ?? a.closedSeconds) + (this.ride?.seconds ?? 0)),
      createdAt: a.createdAt,
    }
  }

  /** The rides the account keeps, newest first, the one going on included; at most `limit`. */
  async rides(limit = Infinity): Promise<RideRecord[]> {
    const a = this.account
    if (!a) throw new Error('no account')
    const open = this.ride
    const rides: RideRecord[] = open ? [{ ...rideRecord(open, ridePoints(a.closedSeconds, open.pointSeconds)), active: true }] : []
    for (const month of this.rideMonthList()) {
      if (rides.length >= limit) break
      rides.push(...(await this.monthRides(month)))
    }
    return rides.slice(0, limit)
  }

  /**
   * Deletes a finished ride from the history, with its points and its time on board.
   * The ride going on cannot be deleted. False if the account keeps no such ride.
   * Call only after `authenticate`.
   */
  async deleteRide(id: string): Promise<boolean> {
    const a = this.account
    if (!a) return false
    for (const month of this.rideMonthList()) {
      const rides = await this.monthRides(month)
      const ride = rides.find((r) => r.id === id)
      if (!ride) continue
      const left = rides.filter((r) => r !== ride)
      this.months.set(month, left)
      const rideMonths = { ...a.rideMonths }
      if (left.length) {
        rideMonths[month] = left.length
        await this.storage.put(rideKey(month), left)
      } else {
        delete rideMonths[month]
        await this.storage.delete(rideKey(month))
      }
      // the points of the ride are whole minutes off the total, so every other ride keeps its own
      const current = this.account ?? a
      this.account = {
        ...current,
        rideMonths,
        closedSeconds: Math.max(0, current.closedSeconds - ride.points * ACCOUNT.secondsPerPoint),
        boardSeconds: Math.max(0, (current.boardSeconds ?? current.closedSeconds) - ride.seconds),
      }
      await this.storage.put(KEYS.account, this.account)
      return true
    }
    return false
  }

  /** Name, picture and level for the chat; call only after `authenticate`. */
  identity(): ChatIdentity {
    const a = this.account
    if (!a) throw new Error('no account')
    return { name: a.name, picture: this.pictureUrl(a), level: levelFor(this.points()) }
  }

  async setName(name: string): Promise<void> {
    await this.update({ name })
  }

  async setPicture(bytes: Uint8Array, type: PictureType): Promise<void> {
    const a = await this.load()
    if (!a) return
    const version = a.pictureVersion + 1
    await this.storage.put(KEYS.picture, { bytes, type, version } satisfies StoredPicture)
    await this.update({ pictureSource: 'upload', pictureVersion: version })
  }

  /** Switches to the Google picture or to none; an uploaded picture is deleted. */
  async usePicture(source: 'google' | 'none'): Promise<boolean> {
    const a = await this.load()
    if (!a || (source === 'google' && !a.googlePicture)) return false
    await this.storage.delete(KEYS.picture)
    await this.update({ pictureSource: source })
    return true
  }

  /** The uploaded picture, if the account shows one. */
  async picture(): Promise<StoredPicture | null> {
    const a = await this.load()
    if (a?.pictureSource !== 'upload') return null
    return (await this.storage.get<StoredPicture>(KEYS.picture)) ?? null
  }

  /**
   * Counts a sign of life from on board: an accepted check-in report
   * (`shared`) or a claim of a check-in without GPS. The time since the
   * previous one on the same vehicle goes to the ride, up to the gap after
   * which a ride counts as over; a report for another vehicle starts a new
   * ride. Only the time between reports with a shared position brings points,
   * so rides without GPS count for the statistics but not for the level.
   */
  async recordRide(info: RideInfo, now: number, shared = true): Promise<void> {
    if (!(await this.load())) return
    await this.settle(now)
    let ride = this.ride
    if (ride && ride.trip !== info.trip) {
      await this.closeRide()
      ride = null
    }
    if (!ride) {
      this.ride = { id: newRideId(), ...info, startedAt: Math.round(now), lastSeen: now, seconds: 0, lastShared: shared ? now : null, pointSeconds: 0 }
    } else {
      const gap = now - ride.lastSeen
      if (gap < ACCOUNT.minReportGapSeconds) return
      // as before rides without GPS were counted: the whole gap between two shared positions brings points
      const sharedGap = shared && ride.lastShared !== null && now - ride.lastShared <= ACCOUNT.continueSeconds ? now - ride.lastShared : 0
      this.ride = {
        ...ride,
        // the start of a check-in knows these, later reports may not
        headsign: info.headsign ?? ride.headsign,
        from: info.from ?? ride.from,
        to: info.to ?? ride.to,
        // the latest realtime data knows best; a report without any keeps what was known
        depDelay: info.depDelay ?? ride.depDelay,
        arrDelay: info.arrDelay ?? ride.arrDelay,
        // a new check-in on the same vehicle counts from zero again
        meters: info.meters === null ? ride.meters : Math.max(info.meters, ride.meters ?? 0),
        seconds: ride.seconds + gap,
        lastSeen: now,
        pointSeconds: Math.min(ride.seconds + gap, ride.pointSeconds + sharedGap),
        lastShared: shared ? now : ride.lastShared,
      }
    }
    await this.storage.put(KEYS.ride, this.ride)
  }

  /** Check-out on `trip`: the ride is over. */
  async endRide(trip: string, now: number): Promise<void> {
    if (!(await this.load())) return
    await this.settle(now)
    if (this.ride?.trip === trip) await this.closeRide()
  }

  /** Closes the open ride when nobody reported on it for too long (it ended with the last report). */
  private async settle(now: number): Promise<void> {
    if (this.ride && now - this.ride.lastSeen > ACCOUNT.continueSeconds) await this.closeRide()
  }

  private async closeRide(): Promise<void> {
    const ride = this.ride
    const a = this.account
    if (!ride || !a) return
    this.ride = null
    const record = rideRecord(ride, ridePoints(a.closedSeconds, ride.pointSeconds))
    this.account = { ...a, closedSeconds: a.closedSeconds + ride.pointSeconds, boardSeconds: (a.boardSeconds ?? a.closedSeconds) + ride.seconds }
    if (ride.seconds > 0) await this.keepRide(record)
    await this.storage.put(KEYS.account, this.account)
    await this.storage.delete(KEYS.ride)
  }

  /** Adds a finished ride to its month and lets months older than the history keeps go. */
  private async keepRide(record: RideRecord): Promise<void> {
    const month = rideMonth(record.startedAt)
    const rides = [record, ...(await this.monthRides(month))].sort((x, y) => y.startedAt - x.startedAt).slice(0, ACCOUNT.maxRidesPerMonth)
    this.months.set(month, rides)
    await this.storage.put(rideKey(month), rides)

    const a = this.account
    if (!a) return
    const rideMonths = { ...a.rideMonths, [month]: rides.length }
    const oldest = monthBefore(record.startedAt, ACCOUNT.keepMonths - 1)
    for (const m of Object.keys(rideMonths)) {
      if (m >= oldest) continue
      delete rideMonths[m]
      this.months.delete(m)
      await this.storage.delete(rideKey(m))
    }
    this.account = { ...a, rideMonths }
  }

  private points(): number {
    return pointsFor((this.account?.closedSeconds ?? 0) + (this.ride?.pointSeconds ?? 0))
  }

  private pictureUrl(a: AccountRecord): string | null {
    if (a.pictureSource === 'upload') return `/api/picture/${this.id}?v=${a.pictureVersion}`
    if (a.pictureSource === 'google') return a.googlePicture
    return null
  }

  private async update(patch: Partial<AccountRecord>): Promise<void> {
    if (!this.account) return
    this.account = { ...this.account, ...patch }
    await this.storage.put(KEYS.account, this.account)
  }
}

/** An open ride as stored, also by older versions (without delays, distance or the GPS part: all of it was shared then). */
function openRideWithDefaults(r: OpenRide): OpenRide {
  return {
    ...r,
    depDelay: r.depDelay ?? null,
    arrDelay: r.arrDelay ?? null,
    meters: r.meters ?? null,
    lastShared: r.lastShared === undefined ? r.lastSeen : r.lastShared,
    pointSeconds: r.pointSeconds ?? r.seconds,
  }
}

/** Points a ride adds on top of `before` seconds: rounding goes over the total, so no minute gets lost between rides. */
const ridePoints = (before: number, seconds: number) => pointsFor(before + seconds) - pointsFor(before)

function rideRecord(r: OpenRide, points: number): RideRecord {
  return {
    id: r.id,
    trip: r.trip,
    line: r.line,
    mode: r.mode,
    color: r.color,
    headsign: r.headsign,
    from: r.from,
    to: r.to,
    startedAt: r.startedAt,
    endedAt: Math.round(r.lastSeen),
    seconds: Math.round(r.seconds),
    points,
    depDelay: r.depDelay,
    arrDelay: r.arrDelay,
    meters: r.meters,
    active: false,
  }
}

/* ---- tokens ---- */

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** 32 random bytes, base64url (43 characters). */
export function newSecret(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(32)))
}

function newRideId(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(9)))
}

async function sha256(text: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')
}

const TOKEN = /^Bearer ([0-9a-f]{64})\.([A-Za-z0-9_-]{43})$/

/**
 * Session token from the Authorization header: "<account id>.<secret>". The id
 * says which account object to ask, the secret proves the session.
 */
export function parseToken(header: string | null): { id: string; secret: string } | null {
  const m = header ? TOKEN.exec(header.trim()) : null
  return m ? { id: m[1], secret: m[2] } : null
}

/* ---- request bodies ---- */

const text = (v: unknown, max: number) => {
  if (typeof v !== 'string') return null
  const s = v.replace(/\s+/g, ' ').trim()
  return s.length > 0 && s.length <= max ? s : null
}

/** A whole number within [min, max], else null. */
const whole = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : null)

/** The ride fields of a check-in report; null if the report itself is unusable. */
export function parseRideInfo(body: unknown): RideInfo | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const trip = typeof b.trip === 'string' && b.trip.length > 0 && b.trip.length <= 300 ? b.trip : null
  const line = text(b.line, 40)
  const mode = ALL_MODE_GROUPS.includes(b.mode as ModeGroup) ? (b.mode as ModeGroup) : null
  if (!trip || !line || !mode) return null
  const color = typeof b.color === 'string' && /^[0-9a-fA-F]{6}$/.test(b.color) ? b.color : null
  return {
    trip,
    line,
    mode,
    color,
    headsign: text(b.headsign, 120),
    from: text(b.from, 120),
    to: text(b.to, 120),
    depDelay: whole(b.depDelay, ACCOUNT.minDelaySeconds, ACCOUNT.maxDelaySeconds),
    arrDelay: whole(b.arrDelay, ACCOUNT.minDelaySeconds, ACCOUNT.maxDelaySeconds),
    meters: whole(b.meters, 0, ACCOUNT.maxRideMeters),
  }
}

/** Image type by its first bytes; only what browsers show everywhere. */
export function pictureType(bytes: Uint8Array): PictureType | null {
  const at = (i: number, ...values: number[]) => values.every((v, k) => bytes[i + k] === v)
  if (bytes.length < 12) return null
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp'
  return null
}
