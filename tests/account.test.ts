import { createHash } from 'node:crypto'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCOUNT, levelFor, levelInfo, pointsForLevel } from '../shared/account'
import { EMPTY_SAVED, savedKey, savedSearchKey } from '../shared/saved'
import type { AccountView, ChatMessage, CheckinReport, Journey, RideHistory, SavedState, SignInResult } from '../shared/types'
import { AccountStore, parseRideInfo, parseToken, pictureType, type AccountStorage, type RideInfo } from '../worker/src/account'
import { Account } from '../worker/src/accountObject'
import { ChatRoom } from '../worker/src/chatRoom'
import { CheckinStore } from '../worker/src/checkins'
import { cleanGooglePicture, GOOGLE_CERTS_URL, GoogleTokenError, resetGoogleKeys, verifyGoogleIdToken, type GoogleIdentity } from '../worker/src/google'
import worker from '../worker/src/index'

describe('levels', () => {
  it('needs 30 more points for each level than for the one before', () => {
    expect([1, 2, 3, 4, 5, 10].map(pointsForLevel)).toEqual([0, 30, 90, 180, 300, 1350])
  })

  it('finds the level for a number of points, also right at the edges', () => {
    expect([0, 29, 30, 89, 90, 179, 180, 299, 300, 1349, 1350].map(levelFor)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 9, 10])
    for (let level = 1; level < 200; level++) {
      expect(levelFor(pointsForLevel(level)), String(level)).toBe(level)
      expect(levelFor(pointsForLevel(level) - 1), String(level)).toBe(Math.max(1, level - 1))
    }
  })

  it('tells how far the next level is', () => {
    expect(levelInfo(100)).toEqual({ level: 3, current: 10, span: 90, missing: 80 })
    expect(levelInfo(0)).toEqual({ level: 1, current: 0, span: 30, missing: 30 })
    expect(levelInfo(-5).level).toBe(1)
    expect(levelInfo(Number.NaN).level).toBe(1)
  })
})

/* ---- Google ID tokens, signed with a key of our own that a faked certs endpoint hands out ---- */

const CLIENT_ID = 'web-client.apps.googleusercontent.com'
const IOS_CLIENT_ID = 'ios-client.apps.googleusercontent.com'
let keys: CryptoKeyPair
let otherKeys: CryptoKeyPair
let jwks: JsonWebKey[] = []
let certFetches = 0

const b64u = (data: ArrayBuffer | string) => Buffer.from(typeof data === 'string' ? data : new Uint8Array(data)).toString('base64url')

async function googleToken(claims: Record<string, unknown> = {}, opts: { kid?: string; key?: CryptoKey } = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const body = {
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    sub: '109876543210987654321',
    email: 'anna@example.com',
    email_verified: true,
    name: 'Anna Beispiel',
    given_name: 'Anna',
    picture: 'https://lh3.googleusercontent.com/a/abc123=s96-c',
    iat: now,
    exp: now + 3600,
    ...claims,
  }
  const head = b64u(JSON.stringify({ alg: 'RS256', kid: opts.kid ?? 'key-1', typ: 'JWT' }))
  const payload = b64u(JSON.stringify(body))
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', opts.key ?? keys.privateKey, new TextEncoder().encode(`${head}.${payload}`))
  return `${head}.${payload}.${b64u(sig)}`
}

function certsResponse(): Response {
  certFetches++
  return Response.json({ keys: jwks }, { headers: { 'cache-control': 'public, max-age=21600' } })
}

beforeAll(async () => {
  const gen = () =>
    crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    ) as Promise<CryptoKeyPair>
  keys = await gen()
  otherKeys = await gen()
  jwks = [{ ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'key-1', alg: 'RS256', use: 'sig' } as JsonWebKey]
})

describe('verifyGoogleIdToken', () => {
  beforeEach(() => {
    resetGoogleKeys()
    certFetches = 0
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      if (String(input) === GOOGLE_CERTS_URL) return certsResponse()
      throw new Error(`unexpected fetch ${String(input)}`)
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('accepts a token signed by Google for one of our client ids', async () => {
    const id = await verifyGoogleIdToken(await googleToken(), [CLIENT_ID, IOS_CLIENT_ID])
    expect(id).toEqual({
      sub: '109876543210987654321',
      email: 'anna@example.com',
      name: 'Anna Beispiel',
      givenName: 'Anna',
      picture: 'https://lh3.googleusercontent.com/a/abc123=s256-c',
    })
    // iOS tokens are issued for the iOS client
    await verifyGoogleIdToken(await googleToken({ aud: IOS_CLIENT_ID }), [CLIENT_ID, IOS_CLIENT_ID])
    // the keys are fetched once and cached
    expect(certFetches).toBe(1)
  })

  it('turns down tokens it cannot trust', async () => {
    const reject = async (token: Promise<string> | string) => {
      await expect(verifyGoogleIdToken(await token, [CLIENT_ID])).rejects.toBeInstanceOf(GoogleTokenError)
    }
    await reject(googleToken({ aud: 'someone-else.apps.googleusercontent.com' }))
    await reject(googleToken({ iss: 'https://evil.example.com' }))
    await reject(googleToken({ exp: Math.floor(Date.now() / 1000) - 3600 }))
    await reject(googleToken({ sub: '' }))
    await reject(googleToken({}, { key: otherKeys.privateKey }))
    await reject(googleToken({}, { kid: 'unknown' }))
    await reject('not.a.token')
    await reject('abc')
    // a valid token with a changed payload
    const [h, , s] = (await googleToken()).split('.')
    await reject(`${h}.${b64u(JSON.stringify({ sub: 'admin', aud: CLIENT_ID, iss: 'accounts.google.com', exp: 9e9 }))}.${s}`)
    await expect(verifyGoogleIdToken(await googleToken(), [])).rejects.toBeInstanceOf(GoogleTokenError)
  })

  it('keeps no unverified e-mail and only Google pictures', async () => {
    const id = await verifyGoogleIdToken(await googleToken({ email_verified: false, picture: 'https://evil.example.com/x.png' }), [CLIENT_ID])
    expect(id.email).toBeNull()
    expect(id.picture).toBeNull()
    expect(cleanGooglePicture('http://lh3.googleusercontent.com/a/x')).toBeNull()
    expect(cleanGooglePicture('https://lh3.googleusercontent.com/a/x')).toBe('https://lh3.googleusercontent.com/a/x')
    expect(cleanGooglePicture('javascript:alert(1)')).toBeNull()
  })
})

/* ---- the account logic on a storage stand-in ---- */

function memoryStorage() {
  const data = new Map<string, unknown>()
  const storage: AccountStorage & { data: Map<string, unknown>; writes: number } = {
    data,
    writes: 0,
    get: async <T>(k: string) => structuredClone(data.get(k)) as T | undefined,
    put: async (k: string, v: unknown) => {
      storage.writes++
      data.set(k, structuredClone(v))
    },
    delete: async (k: string) => data.delete(k),
    deleteAll: async () => data.clear(),
  }
  return storage
}

const GOOGLE: GoogleIdentity = {
  sub: '42',
  email: 'anna@example.com',
  name: 'Anna Beispiel',
  givenName: 'Anna',
  picture: 'https://lh3.googleusercontent.com/a/abc=s256-c',
}
const ACCOUNT_ID = 'a'.repeat(64)
const ride = (trip: string, over: Partial<RideInfo> = {}): RideInfo => ({
  trip,
  line: 'S6',
  mode: 'suburban',
  color: null,
  headsign: 'Essen Hbf',
  from: 'Düsseldorf Hbf',
  to: 'Essen Hbf',
  depDelay: null,
  arrDelay: null,
  meters: null,
  ...over,
})

describe('AccountStore', () => {
  it('creates the account on the first sign-in and opens a session', async () => {
    const store = new AccountStore(memoryStorage(), ACCOUNT_ID)
    const { secret, account } = await store.signIn(GOOGLE, null, 1000)
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(account).toEqual({
      profile: { name: 'Anna', picture: GOOGLE.picture, pictureSource: 'google', hasGooglePicture: true, email: 'anna@example.com' },
      points: 0,
      rides: [],
      rideCount: 0,
      seconds: 0,
      createdAt: 1000,
    })
    expect(await store.authenticate(secret, 1001)).toBe(true)
    expect(await store.authenticate('x'.repeat(43), 1001)).toBe(false)
  })

  it('takes a chat name chosen before signing in, and keeps the name on later sign-ins', async () => {
    const storage = memoryStorage()
    const store = new AccountStore(storage, ACCOUNT_ID)
    expect((await store.signIn(GOOGLE, 'Zugfan', 1000)).account.profile.name).toBe('Zugfan')
    await store.setName('Anna B.')
    const again = new AccountStore(storage, ACCOUNT_ID)
    const { account } = await again.signIn({ ...GOOGLE, email: 'neu@example.com' }, 'Egal', 2000)
    expect(account.profile).toMatchObject({ name: 'Anna B.', email: 'neu@example.com' })
    expect(account.createdAt).toBe(1000)
  })

  it('keeps one session per device, the newest ten, and forgets idle ones', async () => {
    const store = new AccountStore(memoryStorage(), ACCOUNT_ID)
    const secrets: string[] = []
    for (let i = 0; i < ACCOUNT.maxSessions + 2; i++) secrets.push((await store.signIn(GOOGLE, null, 1000 + i)).secret)
    expect(await store.authenticate(secrets[0], 2000)).toBe(false)
    expect(await store.authenticate(secrets[1], 2000)).toBe(false)
    expect(await store.authenticate(secrets[2], 2000)).toBe(true)
    await store.signOut(secrets[2])
    expect(await store.authenticate(secrets[2], 2000)).toBe(false)
    expect(await store.authenticate(secrets.at(-1)!, 1000 + ACCOUNT.sessionIdleSeconds + 100)).toBe(false)
  })

  it('counts the time between reports from on board as points', async () => {
    const store = new AccountStore(memoryStorage(), ACCOUNT_ID)
    await store.signIn(GOOGLE, null, 0)
    // on board from 1000 to 1000 + 25 minutes, a report every 5 seconds
    for (let t = 1000; t <= 1000 + 25 * 60; t += 5) await store.recordRide(ride('trip-1'), t)
    const view = await store.view()
    expect(view.points).toBe(25)
    expect(view.rides).toHaveLength(1)
    expect(view.rides[0]).toMatchObject({ trip: 'trip-1', line: 'S6', from: 'Düsseldorf Hbf', to: 'Essen Hbf', startedAt: 1000, seconds: 1500, points: 25, active: true })
  })

  it('counts a gap (app in the background) when the person is still on the same vehicle afterwards', async () => {
    const store = new AccountStore(memoryStorage(), ACCOUNT_ID)
    await store.signIn(GOOGLE, null, 0)
    await store.recordRide(ride('trip-1'), 1000)
    await store.recordRide(ride('trip-1'), 1000 + 20 * 60)
    expect((await store.view()).points).toBe(20)
    // longer than that: the ride was over, a new one starts
    await store.recordRide(ride('trip-1'), 1000 + 20 * 60 + ACCOUNT.continueSeconds + 1)
    const view = await store.view()
    expect(view.rides.map((r) => [r.points, r.active])).toEqual([
      [0, true],
      [20, false],
    ])
  })

  it('ignores reports that come too fast', async () => {
    const store = new AccountStore(memoryStorage(), ACCOUNT_ID)
    await store.signIn(GOOGLE, null, 0)
    await store.recordRide(ride('trip-1'), 1000)
    await store.recordRide(ride('trip-1'), 1001)
    await store.recordRide(ride('trip-1'), 1001.5)
    expect((await store.view()).rides[0].seconds).toBe(0)
  })

  it('starts a new ride for another vehicle and keeps every minute across rides', async () => {
    const store = new AccountStore(memoryStorage(), ACCOUNT_ID)
    await store.signIn(GOOGLE, null, 0)
    await store.recordRide(ride('trip-1'), 1000)
    await store.recordRide(ride('trip-1'), 1090) // 1.5 minutes
    await store.recordRide(ride('trip-2', { line: 'U79', mode: 'subway' }), 1200)
    await store.recordRide(ride('trip-2', { line: 'U79', mode: 'subway' }), 1290) // 1.5 minutes
    const view = await store.view()
    expect(view.points).toBe(3)
    expect(view.rides.map((r) => [r.line, r.points])).toEqual([
      ['U79', 2],
      ['S6', 1],
    ])
  })

  it('ends the ride at check-out and keeps the history after a restart', async () => {
    const storage = memoryStorage()
    const store = new AccountStore(storage, ACCOUNT_ID)
    const { secret } = await store.signIn(GOOGLE, null, 0)
    await store.recordRide(ride('trip-1'), 1000)
    await store.recordRide(ride('trip-1'), 1600)
    await store.endRide('other-trip', 1610)
    expect((await store.view()).rides[0].active).toBe(true)
    await store.endRide('trip-1', 1610)
    const restarted = new AccountStore(storage, ACCOUNT_ID)
    expect(await restarted.authenticate(secret, 1700)).toBe(true)
    const view = await restarted.view()
    expect(view.points).toBe(10)
    expect(view.rides).toEqual([expect.objectContaining({ trip: 'trip-1', endedAt: 1600, seconds: 600, points: 10, active: false })])
  })

  it('drops rides without time on board from the history', async () => {
    const store = new AccountStore(memoryStorage(), ACCOUNT_ID)
    const { secret } = await store.signIn(GOOGLE, null, 0)
    await store.recordRide(ride('trip-1'), 1000)
    await store.endRide('trip-1', 1001)
    expect(await store.authenticate(secret, 1002)).toBe(true)
    expect((await store.view()).rides).toEqual([])
  })

  it('keeps a ride without GPS for the history and the time on board, without points', async () => {
    const store = new AccountStore(memoryStorage(), ACCOUNT_ID)
    const { secret } = await store.signIn(GOOGLE, null, 0)
    // checked in without a position: a claim every 15 seconds for 20 minutes
    for (let t = 1000; t <= 1000 + 20 * 60; t += 15) await store.recordRide(ride('trip-1', { arrDelay: 240 }), t, false)
    expect(await store.view()).toMatchObject({ points: 0, rideCount: 1, seconds: 1200 })
    await store.endRide('trip-1', 2210)
    expect(await store.authenticate(secret, 2300)).toBe(true)
    const view = await store.view()
    expect(view).toMatchObject({ points: 0, rideCount: 1, seconds: 1200 })
    expect(view.rides).toEqual([expect.objectContaining({ trip: 'trip-1', seconds: 1200, points: 0, arrDelay: 240, active: false })])
  })

  it('gives points only for the time the position was shared', async () => {
    const store = new AccountStore(memoryStorage(), ACCOUNT_ID)
    const { secret } = await store.signIn(GOOGLE, null, 0)
    // 10 minutes without GPS, then 10 minutes sharing, then 10 minutes without again
    for (let t = 1000; t < 1600; t += 15) await store.recordRide(ride('trip-1'), t, false)
    for (let t = 1600; t <= 2200; t += 5) await store.recordRide(ride('trip-1'), t)
    for (let t = 2215; t <= 2800; t += 15) await store.recordRide(ride('trip-1'), t, false)
    await store.endRide('trip-1', 2810)
    expect(await store.authenticate(secret, 2900)).toBe(true)
    const view = await store.view()
    expect(view).toMatchObject({ points: 10, seconds: 1800 })
    expect(view.rides[0]).toMatchObject({ seconds: 1800, points: 10 })
  })

  it('counts the whole gap between two shared positions for the points, also with claims in between', async () => {
    const store = new AccountStore(memoryStorage(), ACCOUNT_ID)
    await store.signIn(GOOGLE, null, 0)
    await store.recordRide(ride('trip-1'), 1000)
    // in a tunnel: only claims
    for (let t = 1015; t < 1300; t += 15) await store.recordRide(ride('trip-1'), t, false)
    await store.recordRide(ride('trip-1'), 1300)
    expect((await store.view()).points).toBe(5)
  })

  it('counts a ride stored before rides without GPS were kept fully for the points', async () => {
    const storage = memoryStorage()
    const { secret } = await new AccountStore(storage, ACCOUNT_ID).signIn(GOOGLE, null, 0)
    const { lastShared: _s, pointSeconds: _p, ...old } = { id: 'r1', ...ride('trip-1'), startedAt: 1000, lastSeen: 1600, seconds: 600, lastShared: 0, pointSeconds: 0 }
    await storage.put('ride', old)
    const store = new AccountStore(storage, ACCOUNT_ID)
    expect(await store.authenticate(secret, 1610)).toBe(true)
    await store.recordRide(ride('trip-1'), 1660)
    expect(await store.view()).toMatchObject({ points: 11, seconds: 660 })
  })

  it('keeps delays and distance of a ride, the latest realtime data wins', async () => {
    const store = new AccountStore(memoryStorage(), ACCOUNT_ID)
    const { secret } = await store.signIn(GOOGLE, null, 0)
    await store.recordRide(ride('trip-1', { depDelay: 120, arrDelay: 180, meters: 0 }), 1000)
    await store.recordRide(ride('trip-1', { arrDelay: 300, meters: 2500 }), 1300)
    // no realtime data in this report, and the GPS slipped back a little: what was known stays
    await store.recordRide(ride('trip-1', { meters: 1800 }), 1600)
    await store.endRide('trip-1', 1610)
    expect(await store.authenticate(secret, 1700)).toBe(true)
    expect((await store.view()).rides[0]).toMatchObject({ depDelay: 120, arrDelay: 300, meters: 2500, active: false })
  })

  it('stores rides by month and keeps all of them, the view only has the latest', async () => {
    const storage = memoryStorage()
    const store = new AccountStore(storage, ACCOUNT_ID)
    const start = Date.UTC(2026, 0, 1, 8) / 1000
    const { secret } = await store.signIn(GOOGLE, null, start)
    const day = 24 * 3600
    // a ride every 5 days, January to May
    for (let i = 0; i < 30; i++) {
      const t = start + i * 5 * day
      await store.recordRide(ride(`trip-${i}`), t)
      await store.recordRide(ride(`trip-${i}`), t + 600)
      await store.endRide(`trip-${i}`, t + 601)
    }
    expect(await store.authenticate(secret, start + 150 * day)).toBe(true)
    const view = await store.view()
    expect(view.rides.map((r) => r.trip)).toEqual(Array.from({ length: ACCOUNT.recentRides }, (_, i) => `trip-${29 - i}`))
    expect(view).toMatchObject({ rideCount: 30, seconds: 30 * 600, points: 300 })
    expect((await store.rides()).map((r) => r.trip)).toEqual(Array.from({ length: 30 }, (_, i) => `trip-${29 - i}`))
    expect([...storage.data.keys()].filter((k) => k.startsWith('rides:')).sort()).toEqual([
      'rides:2026-01',
      'rides:2026-02',
      'rides:2026-03',
      'rides:2026-04',
      'rides:2026-05',
    ])

    const restarted = new AccountStore(storage, ACCOUNT_ID)
    expect(await restarted.authenticate(secret, start + 150 * day)).toBe(true)
    expect(await restarted.rides()).toHaveLength(30)
  })

  it('deletes a finished ride with its points and time, but not the one going on', async () => {
    const storage = memoryStorage()
    const store = new AccountStore(storage, ACCOUNT_ID)
    const t1 = Date.UTC(2026, 0, 10) / 1000
    const t2 = Date.UTC(2026, 1, 10) / 1000
    const { secret } = await store.signIn(GOOGLE, null, t1)
    for (const [trip, t] of [['trip-1', t1], ['trip-2', t2]] as const) {
      await store.recordRide(ride(trip), t)
      await store.recordRide(ride(trip), t + 630)
      await store.endRide(trip, t + 631)
    }
    await store.recordRide(ride('trip-3'), t2 + 1000)
    await store.recordRide(ride('trip-3'), t2 + 1300)
    expect(await store.view()).toMatchObject({ points: 26, rideCount: 3, seconds: 1560 })

    const [open, second, first] = await store.rides()
    expect(await store.deleteRide(open.id)).toBe(false)
    expect(await store.deleteRide('nope')).toBe(false)
    expect(await store.deleteRide(first.id)).toBe(true)
    expect(await store.deleteRide(first.id)).toBe(false)
    expect((await store.rides()).map((r) => r.trip)).toEqual(['trip-3', 'trip-2'])
    expect(await store.view()).toMatchObject({ points: 16, rideCount: 2, seconds: 930 })
    expect(storage.data.has('rides:2026-01')).toBe(false)

    const restarted = new AccountStore(storage, ACCOUNT_ID)
    expect(await restarted.authenticate(secret, t2 + 1400)).toBe(true)
    expect((await restarted.rides()).map((r) => [r.trip, r.points])).toEqual([
      ['trip-3', 5],
      ['trip-2', 11],
    ])
    expect((await restarted.view()).points).toBe(16)
  })

  it('lets rides older than five years go, the points stay', async () => {
    const storage = memoryStorage()
    const store = new AccountStore(storage, ACCOUNT_ID)
    const old = Date.UTC(2020, 0, 15) / 1000
    const recent = Date.UTC(2025, 0, 15) / 1000
    await store.signIn(GOOGLE, null, old)
    for (const [trip, t] of [['trip-old', old], ['trip-new', recent]] as const) {
      await store.recordRide(ride(trip), t)
      await store.recordRide(ride(trip), t + 600)
      await store.endRide(trip, t + 601)
    }
    expect((await store.rides()).map((r) => r.trip)).toEqual(['trip-new'])
    expect(storage.data.has('rides:2020-01')).toBe(false)
    expect(await store.view()).toMatchObject({ points: 20, rideCount: 1, seconds: 1200 })
  })

  it('moves the rides of an older account into months', async () => {
    const storage = memoryStorage()
    const now = Date.UTC(2026, 11, 1) / 1000
    const { secret } = await new AccountStore(storage, ACCOUNT_ID).signIn(GOOGLE, null, now)
    // as older versions kept them: the newest 200 in the account itself, without delays and distance
    const legacy = (id: string, startedAt: number) => ({
      id,
      trip: id,
      line: 'S6',
      mode: 'suburban',
      color: null,
      headsign: null,
      from: 'Düsseldorf Hbf',
      to: 'Essen Hbf',
      startedAt,
      endedAt: startedAt + 600,
      seconds: 600,
      points: 10,
      active: false,
    })
    const stored = storage.data.get('account') as Record<string, unknown>
    delete stored.rideMonths
    delete stored.boardSeconds
    storage.data.set('account', { ...stored, closedSeconds: 1200, rides: [legacy('r2', Date.UTC(2026, 10, 3) / 1000), legacy('r1', Date.UTC(2026, 9, 30) / 1000)] })

    const store = new AccountStore(storage, ACCOUNT_ID)
    expect(await store.authenticate(secret, now + 60)).toBe(true)
    expect(await store.rides()).toEqual([
      { ...legacy('r2', Date.UTC(2026, 10, 3) / 1000), depDelay: null, arrDelay: null, meters: null },
      { ...legacy('r1', Date.UTC(2026, 9, 30) / 1000), depDelay: null, arrDelay: null, meters: null },
    ])
    expect(await store.view()).toMatchObject({ points: 20, rideCount: 2, seconds: 1200 })
    expect(storage.data.get('account')).not.toHaveProperty('rides')
    expect(storage.data.get('rides:2026-10')).toHaveLength(1)
    expect(storage.data.get('rides:2026-11')).toHaveLength(1)
  })

  it('writes little while riding', async () => {
    const storage = memoryStorage()
    const store = new AccountStore(storage, ACCOUNT_ID)
    await store.signIn(GOOGLE, null, 0)
    const before = storage.writes
    for (let t = 1000; t < 1100; t += 5) await store.recordRide(ride('trip-1'), t)
    // one small entry per report, the account itself stays untouched until the ride ends
    expect(storage.writes - before).toBe(20)
    expect(storage.data.get('account')).toMatchObject({ closedSeconds: 0 })
  })

  it('switches between uploaded, Google and no picture', async () => {
    const storage = memoryStorage()
    const store = new AccountStore(storage, ACCOUNT_ID)
    await store.signIn(GOOGLE, null, 0)
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8])
    await store.setPicture(jpeg, 'image/jpeg')
    expect((await store.view()).profile).toMatchObject({ picture: `/api/picture/${ACCOUNT_ID}?v=1`, pictureSource: 'upload' })
    expect(await store.picture()).toEqual({ bytes: jpeg, type: 'image/jpeg', version: 1 })
    await store.setPicture(jpeg, 'image/jpeg')
    expect(store.identity().picture).toBe(`/api/picture/${ACCOUNT_ID}?v=2`)

    expect(await store.usePicture('none')).toBe(true)
    expect((await store.view()).profile.picture).toBeNull()
    expect(await store.picture()).toBeNull()
    expect(storage.data.has('picture')).toBe(false)
    expect(await store.usePicture('google')).toBe(true)
    expect((await store.view()).profile.picture).toBe(GOOGLE.picture)
  })

  it('cannot use a Google picture the Google account does not have', async () => {
    const store = new AccountStore(memoryStorage(), ACCOUNT_ID)
    const { account } = await store.signIn({ ...GOOGLE, picture: null }, null, 0)
    expect(account.profile).toMatchObject({ picture: null, pictureSource: 'none', hasGooglePicture: false })
    expect(await store.usePicture('google')).toBe(false)
  })

  it('shows name, picture and level in the chat', async () => {
    const store = new AccountStore(memoryStorage(), ACCOUNT_ID)
    await store.signIn(GOOGLE, null, 0)
    for (let minute = 0; minute <= 31; minute++) await store.recordRide(ride('trip-1'), 1000 + minute * 60)
    expect(store.identity()).toEqual({ name: 'Anna', picture: GOOGLE.picture, level: 2 })
  })

  it('deletes everything', async () => {
    const storage = memoryStorage()
    const store = new AccountStore(storage, ACCOUNT_ID)
    const { secret } = await store.signIn(GOOGLE, null, 0)
    await store.recordRide(ride('trip-1'), 1000)
    await store.deleteAll()
    expect(storage.data.size).toBe(0)
    expect(await store.authenticate(secret, 1001)).toBe(false)
    // signing in again starts from scratch
    expect((await store.signIn(GOOGLE, null, 2000)).account).toMatchObject({ points: 0, rides: [], createdAt: 2000 })
  })
})

describe('account request parsing', () => {
  it('reads session tokens from the Authorization header', () => {
    const secret = 'A'.repeat(43)
    expect(parseToken(`Bearer ${'0f'.repeat(32)}.${secret}`)).toEqual({ id: '0f'.repeat(32), secret })
    expect(parseToken(`${'0f'.repeat(32)}.${secret}`)).toBeNull()
    expect(parseToken(`Bearer ${'0f'.repeat(32)}.short`)).toBeNull()
    expect(parseToken(null)).toBeNull()
  })

  it('takes the ride, not the position, from a check-in report', () => {
    const report = { trip: 't', device: 'device-0001', line: 'S6', mode: 'suburban', color: 'ff0000', lat: 50, lon: 8, acc: 5, headsign: ' Essen  Hbf ', from: 'Düsseldorf Hbf', to: 'x'.repeat(200) }
    expect(parseRideInfo(report)).toEqual({
      trip: 't',
      line: 'S6',
      mode: 'suburban',
      color: 'ff0000',
      headsign: 'Essen Hbf',
      from: 'Düsseldorf Hbf',
      to: null,
      depDelay: null,
      arrDelay: null,
      meters: null,
    })
    expect(parseRideInfo({ ...report, depDelay: -30, arrDelay: 245.4, meters: 12345.6 })).toMatchObject({ depDelay: -30, arrDelay: 245, meters: 12346 })
    // nonsense is dropped, the report still counts
    expect(parseRideInfo({ ...report, depDelay: 'late', arrDelay: 3 * 24 * 3600, meters: -5 })).toMatchObject({ depDelay: null, arrDelay: null, meters: null })
    expect(parseRideInfo({ ...report, mode: 'rocket' })).toBeNull()
    expect(parseRideInfo(null)).toBeNull()
  })

  it('recognises pictures by their first bytes', () => {
    const pad = (...b: number[]) => new Uint8Array([...b, ...new Array(12).fill(0)])
    expect(pictureType(pad(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg')
    expect(pictureType(pad(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png')
    expect(pictureType(pad(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50))).toBe('image/webp')
    expect(pictureType(new TextEncoder().encode('<svg onload="alert(1)"></svg>'))).toBeNull()
    expect(pictureType(new Uint8Array([0xff, 0xd8]))).toBeNull()
  })
})

/* ---- the account API end to end: worker, account objects, check-in and chat ---- */

describe('account API', () => {
  function fakeState(id: string) {
    const storage = Object.assign(memoryStorage(), { setAlarm: async () => undefined, getAlarm: async () => null })
    return { id: { toString: () => id }, storage, waitUntil: (p: Promise<unknown>) => void background.push(p) }
  }
  const sha = (s: string) => createHash('sha256').update(s).digest('hex')
  const objects = new Map<string, Account>()
  const rooms = new Map<string, ChatRoom>()
  const checkins = new CheckinStore()
  const background: Promise<unknown>[] = []
  let typesafeCalls = 0

  const env = {
    UPSTREAM_BASE: 'https://upstream.test',
    USER_AGENT: 'test',
    GOOGLE_CLIENT_ID: CLIENT_ID,
    GOOGLE_IOS_CLIENT_ID: '',
    TYPESAFE_API_KEY: 'ts-test-key',
    ACCOUNTS: {
      idFromName: (name: string) => ({ toString: () => sha(name) }),
      idFromString: (hex: string) => {
        if (!/^[0-9a-f]{64}$/.test(hex)) throw new TypeError('Invalid Durable Object ID')
        return { toString: () => hex }
      },
      get: (id: { toString(): string }) => {
        const key = id.toString()
        let o = objects.get(key)
        if (!o) {
          o = new Account(fakeState(key) as unknown as DurableObjectState, env)
          objects.set(key, o)
        }
        return o
      },
    },
    CHAT_ROOMS: {
      idFromName: (name: string) => name,
      get: (id: string) => {
        let room = rooms.get(id)
        if (!room) {
          room = new ChatRoom(fakeState(id) as unknown as DurableObjectState, env)
          rooms.set(id, room)
        }
        return room
      },
    },
    CHECKIN_HUB: {
      idFromName: () => 'global',
      get: () => ({
        report: (r: CheckinReport) => checkins.report(r, Date.now() / 1000),
        end: (device: string, trip: string) => checkins.end(device, trip),
        snapshot: () => checkins.snapshot(Date.now() / 1000),
      }),
    },
  } as unknown as Env & { GOOGLE_CLIENT_ID: string; TYPESAFE_API_KEY?: string }
  const ctx = { waitUntil: (p: Promise<unknown>) => void background.push(p), passThroughOnException: () => undefined } as unknown as ExecutionContext

  const call = (path: string, init: RequestInit = {}, token?: string) => {
    const headers = new Headers(init.headers)
    if (token) headers.set('authorization', `Bearer ${token}`)
    return worker.fetch(new Request(`https://api.test${path}`, { ...init, headers }) as Parameters<typeof worker.fetch>[0], env, ctx)
  }
  const post = (path: string, body: unknown, token?: string) =>
    call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, token)
  const settle = async () => {
    await Promise.all(background.splice(0))
  }

  async function signIn(claims: Record<string, unknown> = {}, name?: string): Promise<SignInResult> {
    const res = await post('/api/auth/google', { credential: await googleToken(claims), name })
    expect(res.status).toBe(200)
    return (await res.json()) as SignInResult
  }

  beforeEach(() => {
    resetGoogleKeys()
    typesafeCalls = 0
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-13T08:00:00Z'))
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      if (url === GOOGLE_CERTS_URL) return certsResponse()
      if (url.startsWith('https://api.typesafe.ai/')) {
        typesafeCalls++
        const body = JSON.parse(String(init?.body)) as { state: Record<string, string>; questions: Record<string, unknown> }
        const bad = (s = '') => (/arschloch|idiot/i.test(s) ? 0.97 : 0.02)
        const answers: Record<string, { type: 'noul'; noul: number }> = {}
        if (body.questions.name) answers.name = { type: 'noul', noul: bad(body.state.displayName) }
        if (body.questions.text) answers.text = { type: 'noul', noul: bad(body.state.message) }
        return Response.json({ model: 'jev-1.13.0', answers, usage: { input_tokens: 1, output_tokens: 1 } })
      }
      throw new Error(`unexpected fetch ${url}`)
    })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('hands out the client ids and allows the Authorization header across origins', async () => {
    expect(await (await call('/api/auth/config')).json()).toEqual({ googleClientId: CLIENT_ID, googleIosClientId: null })
    const pre = await call('/api/me', { method: 'OPTIONS' })
    expect(pre.headers.get('access-control-allow-headers')).toContain('authorization')
    expect(pre.headers.get('access-control-allow-methods')).toContain('DELETE')
  })

  it('signs in with Google, the same Google account always lands in the same account', async () => {
    const first = await signIn({ sub: 'user-signin' }, 'Zugfan')
    expect(first.token).toMatch(/^[0-9a-f]{64}\.[A-Za-z0-9_-]{43}$/)
    expect(first.account.profile).toMatchObject({ name: 'Zugfan', email: 'anna@example.com', pictureSource: 'google' })
    const second = await signIn({ sub: 'user-signin' })
    expect(second.token.split('.')[0]).toBe(first.token.split('.')[0])
    expect(second.token).not.toBe(first.token)
    expect(second.account.profile.name).toBe('Zugfan')

    const me = await call('/api/me', {}, first.token)
    expect(me.status).toBe(200)
    expect(((await me.json()) as AccountView).profile.name).toBe('Zugfan')
    // the account id does not give away the Google id
    expect(first.token).not.toContain('user-signin')
  })

  it('turns down bad credentials and missing or wrong sessions', async () => {
    expect((await post('/api/auth/google', { credential: await googleToken({ aud: 'other' }) })).status).toBe(401)
    expect((await post('/api/auth/google', {})).status).toBe(400)
    expect((await call('/api/me')).status).toBe(401)
    const { token } = await signIn({ sub: 'user-wrong' })
    const [id] = token.split('.')
    expect((await call('/api/me', {}, `${id}.${'B'.repeat(43)}`)).status).toBe(401)
    expect((await call('/api/me', {}, `${'1'.repeat(64)}.${'B'.repeat(43)}`)).status).toBe(401)
  })

  it('says when sign-in is not set up', async () => {
    env.GOOGLE_CLIENT_ID = ''
    try {
      expect(await (await call('/api/auth/config')).json()).toEqual({ googleClientId: null, googleIosClientId: null })
      expect((await post('/api/auth/google', { credential: await googleToken() })).status).toBe(503)
    } finally {
      env.GOOGLE_CLIENT_ID = CLIENT_ID
    }
  })

  it('changes the name after Jev checked it', async () => {
    const { token } = await signIn({ sub: 'user-rename' })
    const ok = await post('/api/me/name', { name: '  Anna B. ' }, token)
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as AccountView).profile.name).toBe('Anna B.')
    vi.setSystemTime(Date.now() + 2000)
    const bad = await post('/api/me/name', { name: 'Arschloch' }, token)
    expect(bad.status).toBe(422)
    expect(await bad.json()).toEqual({ error: 'rejected', fields: ['name'] })
    vi.setSystemTime(Date.now() + 2000)
    expect((await post('/api/me/name', { name: 'A' }, token)).status).toBe(400)
    expect(typesafeCalls).toBe(2)
  })

  it('stores an uploaded picture and serves it to everybody', async () => {
    const { token } = await signIn({ sub: 'user-picture' })
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(200).fill(7), 0xff, 0xd9])
    const up = await call('/api/me/picture', { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: jpeg }, token)
    expect(up.status).toBe(200)
    const url = ((await up.json()) as AccountView).profile.picture!
    expect(url).toMatch(/^\/api\/picture\/[0-9a-f]{64}\?v=1$/)

    const img = await call(url)
    expect(img.status).toBe(200)
    expect(img.headers.get('content-type')).toBe('image/jpeg')
    expect(img.headers.get('cache-control')).toContain('immutable')
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(jpeg)

    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>')
    expect((await call('/api/me/picture', { method: 'PUT', body: svg }, token)).status).toBe(400)
    const huge = new Uint8Array(ACCOUNT.maxPictureBytes + 1)
    huge.set([0xff, 0xd8, 0xff])
    expect((await call('/api/me/picture', { method: 'PUT', body: huge }, token)).status).toBe(413)

    const none = await post('/api/me/picture', { source: 'none' }, token)
    expect(((await none.json()) as AccountView).profile.picture).toBeNull()
    expect((await call(url)).status).toBe(404)
    expect((await call(`/api/picture/${'z'.repeat(64)}`)).status).toBe(404)
  })

  it('collects points while checked in and shows the ride in the history', async () => {
    const { token } = await signIn({ sub: 'user-rides' })
    const report = { trip: 'trip-ride', device: 'device-ride', line: 'RE1', mode: 'regional', color: null, lat: 51.2, lon: 6.8, acc: 10, age: 0, headsign: 'Aachen Hbf', from: 'Düsseldorf Hbf', to: 'Köln Hbf' }
    for (let minute = 0; minute <= 12; minute++) {
      vi.setSystemTime(new Date(Date.UTC(2026, 11, 13, 8, minute)))
      expect((await post('/api/checkin', report, token)).status).toBe(200)
      await settle()
    }
    // anonymous check-ins still work and count for nobody
    expect((await post('/api/checkin', { ...report, device: 'device-anon' })).status).toBe(200)
    await post('/api/checkin/end', { trip: 'trip-ride', device: 'device-ride' }, token)
    await settle()

    const me = (await (await call('/api/me', {}, token)).json()) as AccountView
    expect(me.points).toBe(12)
    expect(me.rides).toEqual([
      expect.objectContaining({ trip: 'trip-ride', line: 'RE1', mode: 'regional', headsign: 'Aachen Hbf', from: 'Düsseldorf Hbf', to: 'Köln Hbf', points: 12, active: false }),
    ])
    // the account keeps no position
    expect(JSON.stringify(me)).not.toContain('51.2')
  })

  it('lists every ride with its delays and distance', async () => {
    const { token } = await signIn({ sub: 'user-history' })
    const report = { trip: 'trip-history', device: 'device-history', line: 'ICE 23', mode: 'longdistance', color: null, lat: 50.1, lon: 8.6, acc: 8, age: 0, headsign: 'Köln Hbf', from: 'Frankfurt Hbf', to: 'Köln Hbf', depDelay: 60, arrDelay: 420 }
    for (let minute = 0; minute <= 5; minute++) {
      vi.setSystemTime(new Date(Date.UTC(2026, 11, 13, 9, minute)))
      expect((await post('/api/checkin', { ...report, meters: minute * 2000 }, token)).status).toBe(200)
      await settle()
    }
    await post('/api/checkin/end', { trip: 'trip-history', device: 'device-history' }, token)
    await settle()

    const res = await call('/api/me/rides', {}, token)
    expect(res.status).toBe(200)
    expect(((await res.json()) as RideHistory).rides).toEqual([
      expect.objectContaining({ trip: 'trip-history', from: 'Frankfurt Hbf', depDelay: 60, arrDelay: 420, meters: 10000, seconds: 300, active: false }),
    ])
    expect(await (await call('/api/me', {}, token)).json()).toMatchObject({ rideCount: 1, seconds: 300 })
    expect((await call('/api/me/rides')).status).toBe(401)
  })

  it('shows name, picture and level in the chat for signed-in senders', async () => {
    const { token, account } = await signIn({ sub: 'user-chat' })
    const res = await post('/api/chat', { trip: 'trip-chat', device: 'device-chat1', text: 'Hallo zusammen' }, token)
    expect(res.status).toBe(200)
    const { message } = (await res.json()) as { message: ChatMessage }
    expect(message).toMatchObject({ name: 'Anna', text: 'Hallo zusammen', picture: account.profile.picture, level: 1 })

    // the name in the request does not matter when signed in
    const other = await post('/api/chat', { trip: 'trip-chat', device: 'device-chat2', name: 'Fake', text: 'Moin' }, token)
    expect(((await other.json()) as { message: ChatMessage }).message.name).toBe('Anna')

    // anonymous senders keep their own name, without picture and level
    const anon = await post('/api/chat', { trip: 'trip-chat', device: 'device-chat3', name: 'Ben', text: 'Hi' })
    const anonMessage = ((await anon.json()) as { message: ChatMessage }).message
    expect(anonMessage.name).toBe('Ben')
    expect(anonMessage).not.toHaveProperty('level')
    expect((await post('/api/chat', { trip: 'trip-chat', device: 'device-chat4', text: 'ohne Namen' })).status).toBe(400)

    // a session that is gone cannot post under the account
    const wrongSecret = `${token.split('.')[0]}.${'B'.repeat(43)}`
    expect((await post('/api/chat', { trip: 'trip-chat', device: 'device-chat5', text: 'x' }, wrongSecret)).status).toBe(401)
  })

  it('keeps saved connections for every device of the account', async () => {
    const phone = await signIn({ sub: 'user-saved' })
    const laptop = await signIn({ sub: 'user-saved' })
    const now = Date.now() / 1000
    const journey: Journey = {
      dep: now + 600,
      arr: now + 1800,
      scheduledDep: now + 600,
      scheduledArr: now + 1800,
      transfers: 0,
      legs: [{ kind: 'walk', from: null, to: null, dep: now + 600, arr: now + 1800, distance: 900 }],
    }
    const entry = { key: savedKey(journey), journey, fromLabel: 'A', toLabel: 'B', via: [], savedAt: now, updatedAt: now }

    expect((await post('/api/me/saved', { saved: [], removed: [] })).status).toBe(401)
    expect((await post('/api/me/saved', { saved: 'all' }, phone.token)).status).toBe(400)
    const pushed = (await (await post('/api/me/saved', { saved: [entry], removed: [] }, phone.token)).json()) as SavedState
    expect(pushed.saved).toEqual([entry])
    // the other device gets it with its own (empty) list
    expect(await (await post('/api/me/saved', { saved: [], removed: [] }, laptop.token)).json()).toEqual(pushed)

    // removed on the laptop: gone for the phone too
    const removal = { key: entry.key, removedAt: now + 5, until: now + 99999 }
    await post('/api/me/saved', { saved: [], removed: [removal] }, laptop.token)
    expect(await (await post('/api/me/saved', { saved: [entry], removed: [] }, phone.token)).json()).toEqual({ ...EMPTY_SAVED, removed: [removal] })

    // another account sees none of it
    const other = await signIn({ sub: 'user-saved-other' })
    expect(await (await post('/api/me/saved', { saved: [], removed: [] }, other.token)).json()).toEqual(EMPTY_SAVED)

    // deleting the account deletes them as well
    await post('/api/me/saved', { saved: [{ ...entry, savedAt: now + 10, updatedAt: now + 10 }], removed: [] }, phone.token)
    expect((await call('/api/me', { method: 'DELETE' }, phone.token)).status).toBe(200)
    const fresh = await signIn({ sub: 'user-saved' })
    expect(await (await post('/api/me/saved', { saved: [], removed: [] }, fresh.token)).json()).toEqual(EMPTY_SAVED)
  })

  it('keeps saved searches for every device, also when a device without them syncs', async () => {
    const phone = await signIn({ sub: 'user-searches' })
    const laptop = await signIn({ sub: 'user-searches' })
    const now = Date.now() / 1000
    const place = (id: string) => ({ id, name: `Halt ${id}`, type: 'STOP' as const, lat: 50.1, lon: 8.6, area: 'Frankfurt' })
    const search = { from: place('a'), to: place('b'), via: [{ place: place('v'), stay: 10 }], savedAt: now }
    const entry = { key: savedSearchKey(search), ...search }

    const pushed = (await (await post('/api/me/saved', { ...EMPTY_SAVED, searches: [entry] }, phone.token)).json()) as SavedState
    expect(pushed.searches).toEqual([entry])
    // an app from before saved searches sends none and still gets them
    expect(await (await post('/api/me/saved', { saved: [], removed: [] }, laptop.token)).json()).toEqual(pushed)
    expect(((await (await post('/api/me/saved', { saved: [], removed: [] }, phone.token)).json()) as SavedState).searches).toEqual([entry])

    // removed on the laptop: gone for the phone too
    const removal = { key: entry.key, removedAt: now + 5, until: now + 99999 }
    await post('/api/me/saved', { ...EMPTY_SAVED, removedSearches: [removal] }, laptop.token)
    const after = (await (await post('/api/me/saved', { ...EMPTY_SAVED, searches: [entry] }, phone.token)).json()) as SavedState
    expect(after).toEqual({ ...EMPTY_SAVED, removedSearches: [removal] })
    expect((await post('/api/me/saved', { saved: [], removed: [], searches: 'all' }, phone.token)).status).toBe(400)
  })

  it('signs out one device and deletes the whole account', async () => {
    const a = await signIn({ sub: 'user-delete' })
    const b = await signIn({ sub: 'user-delete' })
    expect((await post('/api/auth/logout', {}, a.token)).status).toBe(200)
    expect((await call('/api/me', {}, a.token)).status).toBe(401)
    expect((await call('/api/me', {}, b.token)).status).toBe(200)

    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(20).fill(1)])
    const picture = ((await (await call('/api/me/picture', { method: 'PUT', body: jpeg }, b.token)).json()) as AccountView).profile.picture!
    expect((await call('/api/me', { method: 'DELETE' }, b.token)).status).toBe(200)
    expect((await call('/api/me', {}, b.token)).status).toBe(401)
    expect((await call(picture)).status).toBe(404)
    // a fresh start on the next sign-in
    const again = await signIn({ sub: 'user-delete' })
    expect(again.account).toMatchObject({ points: 0, rides: [] })
  })
})
