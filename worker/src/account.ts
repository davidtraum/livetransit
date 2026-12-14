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
  /** seconds on board of all finished rides */
  closedSeconds: number
  createdAt: number
  /** finished rides, newest first */
  rides: RideRecord[]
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

export class AccountStore {
  /** undefined = not read from storage yet, null = no account */
  private account: AccountRecord | null | undefined
  private sessions: Session[] = []
  private ride: OpenRide | null = null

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
        this.account = account ?? null
        this.sessions = sessions ?? []
        this.ride = ride ?? null
      }
    }
    return this.account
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
        createdAt: Math.round(now),
        rides: [],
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
    return { secret, account: this.view(now) }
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
  }

  /** The own view of the account; call only after `authenticate` (which also closes a stale ride). */
  view(now: number): AccountView {
    const a = this.account
    if (!a) throw new Error('no account')
    const rides = [...a.rides]
    const open = this.ride
    if (open) rides.unshift({ ...rideRecord(open, ridePoints(a.closedSeconds, open.seconds)), active: true })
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
      createdAt: a.createdAt,
    }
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
   * Counts an accepted check-in report: the time since the previous report on
   * the same vehicle goes to the ride (and its points), up to the gap after
   * which a ride counts as over. A report for another vehicle starts a new ride.
   */
  async recordRide(info: RideInfo, now: number): Promise<void> {
    if (!(await this.load())) return
    await this.settle(now)
    let ride = this.ride
    if (ride && ride.trip !== info.trip) {
      await this.closeRide()
      ride = null
    }
    if (!ride) {
      this.ride = { id: newRideId(), ...info, startedAt: Math.round(now), lastSeen: now, seconds: 0 }
    } else {
      const gap = now - ride.lastSeen
      if (gap < ACCOUNT.minReportGapSeconds) return
      this.ride = {
        ...ride,
        // the start of a check-in knows these, later reports may not
        headsign: info.headsign ?? ride.headsign,
        from: info.from ?? ride.from,
        to: info.to ?? ride.to,
        seconds: ride.seconds + gap,
        lastSeen: now,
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
    const rides = ride.seconds > 0 ? [rideRecord(ride, ridePoints(a.closedSeconds, ride.seconds)), ...a.rides] : a.rides
    this.account = { ...a, closedSeconds: a.closedSeconds + ride.seconds, rides: rides.slice(0, ACCOUNT.keepRides) }
    await this.storage.put(KEYS.account, this.account)
    await this.storage.delete(KEYS.ride)
  }

  private points(): number {
    return pointsFor((this.account?.closedSeconds ?? 0) + (this.ride?.seconds ?? 0))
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

/** The ride fields of a check-in report; null if the report itself is unusable. */
export function parseRideInfo(body: unknown): RideInfo | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const trip = typeof b.trip === 'string' && b.trip.length > 0 && b.trip.length <= 300 ? b.trip : null
  const line = text(b.line, 40)
  const mode = ALL_MODE_GROUPS.includes(b.mode as ModeGroup) ? (b.mode as ModeGroup) : null
  if (!trip || !line || !mode) return null
  const color = typeof b.color === 'string' && /^[0-9a-fA-F]{6}$/.test(b.color) ? b.color : null
  return { trip, line, mode, color, headsign: text(b.headsign, 120), from: text(b.from, 120), to: text(b.to, 120) }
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
