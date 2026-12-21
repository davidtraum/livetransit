import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import de from '../app/src/i18n/de'
import { LOCALES, type Locale } from '../app/src/i18n/detect'
import en from '../app/src/i18n/en'
import italian from '../app/src/i18n/it'
import pl from '../app/src/i18n/pl'
import { polishPlural } from '../app/src/i18n/plural'
import { journeyOf } from '../shared/journey'
import type { Note, WatchSync } from '../shared/notify'
import type { ChatMessage, JourneyStop, JourneyTransitLeg } from '../shared/types'
import { deadTarget, fcmMessage, parseServiceAccount, serviceAccountJwt, type Push } from '../worker/src/fcm'
import { ChatRoom } from '../worker/src/chatRoom'
import { JourneyWatch } from '../worker/src/journeyWatch'
import { notePush, toLocale, translate } from '../worker/src/notifyText'

/* ---- texts ---- */

type Tree = { [key: string]: string | Tree }
const keysOf = (tree: Tree, prefix = ''): string[] =>
  Object.entries(tree).flatMap(([k, v]) => (typeof v === 'string' ? [`${prefix}${k}`] : keysOf(v, `${prefix}${k}.`)))

describe('translate', () => {
  const i18n = createI18n({ legacy: false, locale: 'de', fallbackLocale: 'de', messages: { de, en, pl, it: italian }, pluralRules: { pl: polishPlural } })
  const keys = [
    ...keysOf((de as unknown as Tree).notify, 'notify.'),
    ...keysOf((de as unknown as Tree).current, 'current.'),
    ...keysOf((de as unknown as Tree).liveJourney, 'liveJourney.'),
  ]
  const params = { line: 'RE 4', place: 'Mannheim', goal: 'Karlsruhe', time: '09:50', track: '7', platform: 'Gleis 7', stop: 'Köln', name: 'Ana', text: 'Hallo', walk: '5 min', duration: '3 min', from: '1', to: '2', issue: 'x', m: 4, h: 1 }

  it.each(LOCALES)('reads the app texts as vue-i18n does (%s)', (locale) => {
    i18n.global.locale.value = locale
    for (const key of keys) {
      for (const n of [0, 1, 2, 5, 22]) {
        expect(translate(locale, key, { ...params, n }), `${key} n=${n}`).toBe(i18n.global.t(key, { ...params, n }, n))
      }
    }
  })

  it('falls back to English for languages the app does not speak', () => {
    expect(toLocale('fr')).toBe('en')
    expect(toLocale('pl')).toBe('pl')
  })
})

const T = 1_800_000_000 // 2027-01-15 09:00 in Berlin
const min = (m: number) => T + m * 60
const ctx = (locale: Locale = 'de') => ({ locale, timeZone: 'Europe/Berlin', now: min(36), goal: 'Karlsruhe, Kaiserstraße 1' })

describe('notePush', () => {
  const change: Note = { kind: 'change', tripId: 'ice', at: 'Mannheim Hauptbahnhof', arrives: min(40), line: 'RE 4 (4711)', time: min(50), track: '7', rail: true, spare: 7 * 60 }

  it('says where to change and how', () => {
    const p = notePush(change, ctx())
    expect(p).toMatchObject({ title: 'In 4 min umsteigen in Mannheim Hbf', body: 'Weiter mit RE 4 um 09:50 von Gleis 7. 7 min zum Umsteigen.' })
    expect(p).toMatchObject({ channel: 'transfers', tag: 'guide', thread: 'journey', data: { route: '/journey', kind: 'change' } })
    expect(notePush({ ...change, spare: -60, track: null }, ctx('en')).body).toBe('Continue on RE 4 at 09:50. The connection is hard to make.')
    expect(notePush({ ...change, spare: 2 * 60, track: '3', rail: false }, ctx('pl')).body).toBe('Dalej: RE 4 o 09:50, stanowisko 3. 2 min na przesiadkę.')
  })

  it('tells problems with the goal', () => {
    const p = notePush({ kind: 'issue', issue: 'cancelled', tripId: 'ice', line: 'ICE 593', place: null, track: null, rail: true, minutes: null, time: min(0) }, ctx())
    expect(p).toMatchObject({ title: 'ICE 593 fällt aus', body: 'Such dir eine Alternative für deine Fahrt nach Karlsruhe, Kaiserstraße 1.', channel: 'changes' })
  })

  it('tells the delay, and when it is gone', () => {
    expect(notePush({ kind: 'delay', minutes: 12, time: min(92), place: 'Karlsruhe Hbf' }, ctx('it'))).toMatchObject({
      title: 'Arrivo 12 min più tardi',
      body: 'Arrivo a Karlsruhe Hbf ora alle 10:32.',
    })
    expect(notePush({ kind: 'delay', minutes: 2, time: min(82), place: 'Karlsruhe Hbf' }, ctx())).toMatchObject({ title: 'Alles im Plan' })
  })

  it('says when to set off', () => {
    const setOff: Note = { kind: 'setOff', tripId: 'ice', line: 'ICE 593', stop: 'Frankfurt Hbf', time: min(45), track: '7', rail: true, walk: true, leaveAt: min(39) }
    expect(notePush(setOff, ctx())).toMatchObject({ title: 'In 3 min losgehen', body: 'Zu Frankfurt Hbf: ICE 593 fährt dort um 09:45 von Gleis 7.' })
    expect(notePush({ ...setOff, walk: false, track: null }, ctx('en'))).toMatchObject({ title: 'ICE 593 leaves in 9 min', body: 'From Frankfurt Hbf at 09:45.' })
  })

  it('asks to check in when a ride leaves', () => {
    const board: Note = { kind: 'board', tripId: 're', line: 'RE 4 (4711)', mode: 'regional', stop: 'Mannheim Hbf', time: min(36) }
    expect(notePush(board, ctx())).toMatchObject({ title: 'RE 4 fährt ab', body: 'Checke jetzt ein.', channel: 'checkin', tag: 'guide', data: { route: '/journey', kind: 'board' } })
    // a bare number gets its kind of vehicle, as on the journey page
    expect(notePush({ ...board, line: '460', mode: 'bus' }, ctx('en'))).toMatchObject({ title: 'Bus 460 is departing', body: 'Check in now.' })
  })

  it('tells chat messages and the end of a check-in', () => {
    expect(notePush({ kind: 'chat', tripId: 'x', line: 'S 6', name: 'Ana', text: 'Wir stehen' }, ctx())).toMatchObject({
      title: 'Chat an Bord · S 6',
      body: 'Ana: Wir stehen',
      channel: 'chat',
      data: { route: '/chat' },
    })
    expect(notePush({ kind: 'checkinEnd', tripId: 'x', startedAt: 1, line: 'S 6', stop: 'Köln Hbf', reason: 'arrived' }, ctx('pl'))).toMatchObject({
      title: 'Zameldowanie zakończone',
      body: 'Jesteś na miejscu: Köln Hbf.',
    })
  })
})

/* ---- Firebase Cloud Messaging ---- */

let keys: CryptoKeyPair
let serviceAccountJson: string

beforeAll(async () => {
  keys = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keys.privateKey))
  const pem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(der).toString('base64').replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`
  serviceAccountJson = JSON.stringify({ type: 'service_account', project_id: 'bahnpilot-test', client_email: 'push@bahnpilot-test.iam.gserviceaccount.com', private_key: pem })
})

describe('fcm', () => {
  it('reads the service account', () => {
    expect(parseServiceAccount(undefined)).toBeNull()
    expect(parseServiceAccount('{')).toBeNull()
    expect(parseServiceAccount(serviceAccountJson)).toMatchObject({ project_id: 'bahnpilot-test', token_uri: 'https://oauth2.googleapis.com/token' })
  })

  it('signs the token request with the private key', async () => {
    const sa = parseServiceAccount(serviceAccountJson)!
    const jwt = await serviceAccountJwt(sa, 1000)
    const [head, claims, signature] = jwt.split('.')
    const decode = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
    expect(JSON.parse(decode(head).toString())).toEqual({ alg: 'RS256', typ: 'JWT' })
    expect(JSON.parse(decode(claims).toString())).toMatchObject({ iss: sa.client_email, aud: sa.token_uri, iat: 1000, exp: 4600 })
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', keys.publicKey, decode(signature), new TextEncoder().encode(`${head}.${claims}`))
    expect(ok).toBe(true)
  })

  const push: Push = { title: 'T', body: 'B', channel: 'chat', tag: 'chat', thread: 'chat', ttl: 600, data: { route: '/chat', kind: 'chat' } }

  it('builds the message per platform', () => {
    expect(fcmMessage('fid', 'android', push, 1000).message).toEqual({
      fid: 'fid',
      notification: { title: 'T', body: 'B' },
      data: { route: '/chat', kind: 'chat' },
      android: { priority: 'HIGH', ttl: '600s', notification: { channel_id: 'chat', tag: 'chat', color: '#2f9e44', icon: 'ic_stat_notify', default_sound: true } },
    })
    expect(fcmMessage('fid', 'ios', push, 1000).message).toMatchObject({
      apns: { headers: { 'apns-priority': '10', 'apns-expiration': '1600', 'apns-collapse-id': 'chat' }, payload: { aps: { sound: 'default', 'thread-id': 'chat' } } },
    })
  })

  it('knows a dead target', () => {
    expect(deadTarget(404, '')).toBe(true)
    expect(deadTarget(400, '{"error":{"details":[{"errorCode":"INVALID_ARGUMENT"}],"message":"The registration token is not a valid FCM registration token"}}')).toBe(true)
    expect(deadTarget(400, '{"error":{"message":"Invalid JSON payload"}}')).toBe(false)
    expect(deadTarget(500, 'UNREGISTERED')).toBe(false)
  })
})

/* ---- a device's watch, on stand-ins for storage, other objects and the network ---- */

function fakeState() {
  const data = new Map<string, unknown>()
  let alarm: number | null = null
  const storage = {
    get: async (k: string) => structuredClone(data.get(k)),
    put: async (k: string, v: unknown) => void data.set(k, structuredClone(v)),
    deleteAll: async () => data.clear(),
    getAlarm: async () => alarm,
    setAlarm: async (t: number) => void (alarm = t),
    deleteAlarm: async () => void (alarm = null),
  }
  return { storage, waitUntil: () => undefined, data, alarm: () => alarm }
}

function stop(name: string, time: number, over: Partial<JourneyStop> = {}): JourneyStop {
  return { name, time, scheduled: time, track: null, trackChanged: false, cancelled: false, ...over }
}

function ride(tripId: string, line: string, from: JourneyStop, to: JourneyStop, over: Partial<JourneyTransitLeg> = {}): JourneyTransitLeg {
  return { kind: 'transit', tripId, line, mode: 'regional', headsign: null, operator: null, realtime: true, cancelled: false, from, to, intermediate: [], runStart: null, runEnd: null, ...over }
}

describe('JourneyWatch', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function setup() {
    const sent: { fid: string; title: string; body: string }[] = []
    /** everything that went to FCM, the live updates included */
    const messages: Record<string, any>[] = []
    let unregistered = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.startsWith('https://oauth2.googleapis.com/')) return Response.json({ access_token: 'access', expires_in: 3600 })
        if (url.startsWith('https://fcm.googleapis.com/')) {
          if (unregistered) return new Response('{"error":{"status":"NOT_FOUND"}}', { status: 404 })
          const { message } = JSON.parse(String(init?.body))
          messages.push(message)
          if (message.notification) sent.push({ fid: message.fid, ...message.notification })
          return Response.json({ name: 'projects/x/messages/1' })
        }
        // the live data stays out of reach: the times the app sent count
        return new Response('down', { status: 503 })
      }),
    )
    const rooms = new Map<string, { subscribe: ReturnType<typeof vi.fn>; unsubscribe: ReturnType<typeof vi.fn> }>()
    const room = (trip: string) => {
      if (!rooms.has(trip)) rooms.set(trip, { subscribe: vi.fn(async () => undefined), unsubscribe: vi.fn(async () => undefined) })
      return rooms.get(trip)!
    }
    const env = {
      FCM_SERVICE_ACCOUNT: serviceAccountJson,
      UPSTREAM_BASE: 'https://transitous.invalid',
      USER_AGENT: 'test',
      CHAT_ROOMS: { idFromName: (n: string) => n, get: (n: string) => room(n) },
    }
    const state = fakeState()
    const watch = new JourneyWatch(state as never, env as never)
    return { watch, state, sent, messages, rooms, room, unregister: () => (unregistered = true) }
  }

  const journey = journeyOf([
    ride('ice', 'ICE 593', stop('Frankfurt Hbf', min(0), { track: '7' }), stop('Mannheim Hbf', min(40))),
    ride('re', 'RE 4', stop('Mannheim Hbf', min(50), { track: '7' }), stop('Karlsruhe Hbf', min(80))),
  ])
  const sync = (over: Partial<WatchSync> = {}): WatchSync => ({
    device: 'device-1234',
    fid: 'cR_9dXeY0kZ3eW8xL1aB2c',
    platform: 'android',
    locale: 'de',
    timeZone: 'Europe/Berlin',
    topics: { live: true, changes: true, transfers: true, checkin: true, chat: true },
    journey: { key: 'k1', journey, tail: null, incomplete: false, toLabel: 'Karlsruhe' },
    checkin: null,
    seen: null,
    ended: null,
    live: null,
    ...over,
  })

  it('sends the change when it is due, once, and looks again in time', async () => {
    vi.useFakeTimers({ now: min(30) * 1000, toFake: ['Date'] })
    const { watch, state, sent } = setup()
    await watch.sync(sync())
    expect(state.alarm()).toBe(min(30) * 1000 + 2000)
    await watch.alarm()
    expect(sent).toEqual([])
    // next look at the reminder, four minutes before the arrival
    expect(state.alarm()).toBe(min(31) * 1000)

    vi.setSystemTime(min(36) * 1000)
    await watch.alarm()
    expect(sent.map((s) => s.title)).toEqual(['In 4 min umsteigen in Mannheim Hbf'])
    expect(sent[0]).toMatchObject({ fid: 'cR_9dXeY0kZ3eW8xL1aB2c', body: 'Weiter mit RE 4 um 09:50 von Gleis 7. 10 min zum Umsteigen.' })
    await watch.alarm()
    expect(sent).toHaveLength(1)
  })

  it('does not tell what the app showed, nor topics switched off', async () => {
    vi.useFakeTimers({ now: min(36) * 1000, toFake: ['Date'] })
    const { watch, sent } = setup()
    await watch.sync(sync({ seen: { keys: ['change|ice|Mannheim Hbf'], late: 0 } }))
    await watch.alarm()
    expect(sent).toEqual([])

    const off = setup()
    vi.setSystemTime(min(77) * 1000)
    await off.watch.sync(sync({ topics: { live: true, changes: true, transfers: false, checkin: true, chat: true } }))
    await off.watch.alarm()
    expect(off.sent).toEqual([])
  })

  it('ends the check-in when its time is up and leaves its chat', async () => {
    vi.useFakeTimers({ now: min(10) * 1000, toFake: ['Date'] })
    const { watch, sent, room } = setup()
    const checkin = { tripId: 'ice', line: 'ICE 593', alightName: 'Mannheim Hbf', startedAt: min(0), deadline: min(60) }
    await watch.sync(sync({ journey: null, checkin }))
    expect(room('ice').subscribe).toHaveBeenCalledWith('device-1234', expect.stringMatching(/^[0-9a-f]{16}$/), min(70))

    vi.setSystemTime(min(60) * 1000)
    await watch.alarm()
    expect(sent.map((s) => [s.title, s.body])).toEqual([['Check-in beendet', 'Deine Fahrt mit ICE 593 bis Mannheim Hbf ist vorbei.']])
    expect(room('ice').unsubscribe).toHaveBeenCalledWith('device-1234')
  })

  it('tells chat messages of the vehicle checked in to', async () => {
    vi.useFakeTimers({ now: min(10) * 1000, toFake: ['Date'] })
    const { watch, sent } = setup()
    const checkin = { tripId: 'ice', line: 'ICE 593', alightName: 'Mannheim Hbf', startedAt: min(0), deadline: min(60) }
    await watch.sync(sync({ checkin }))
    const message: ChatMessage = { seq: 1, author: 'a', name: 'Ana', text: 'Klima ist aus', time: min(10) }
    await watch.chat('other-trip', message)
    await watch.chat('ice', message)
    expect(sent.map((s) => [s.title, s.body])).toEqual([['Chat an Bord · ICE 593', 'Ana: Klima ist aus']])
  })

  it('tells a check-in that ended in the background right away', async () => {
    vi.useFakeTimers({ now: min(41) * 1000, toFake: ['Date'] })
    const { watch, sent } = setup()
    const ended = { kind: 'checkinEnd' as const, tripId: 'ice', startedAt: min(0), line: 'ICE 593', stop: 'Mannheim Hbf', reason: 'arrived' as const }
    await watch.sync(sync({ ended }))
    await watch.sync(sync({ ended }))
    expect(sent.map((s) => s.body)).toEqual(['Du bist in Mannheim Hbf angekommen.'])
  })

  it('forgets everything once the FID is dead', async () => {
    vi.useFakeTimers({ now: min(36) * 1000, toFake: ['Date'] })
    const { watch, state, unregister } = setup()
    await watch.sync(sync())
    unregister()
    await watch.alarm()
    expect(state.data.size).toBe(0)
    expect(state.alarm()).toBeNull()
  })

  /* ---- the journey live ---- */

  const android = { offset: 0, activity: null, activityKey: null, start: null }
  const card = (m: Record<string, any>) => (m.data?.live ? JSON.parse(m.data.live) : null)

  it('shows the journey live on Android, only when something changed', async () => {
    vi.useFakeTimers({ now: min(-70) * 1000, toFake: ['Date'] })
    const { watch, state, messages } = setup()
    await watch.sync(sync({ live: android }))
    await watch.alarm()
    // too early: nothing yet, but a look by the time it starts
    expect(messages).toEqual([])
    expect(state.alarm()).toBeLessThanOrEqual(min(-60) * 1000)

    vi.setSystemTime(min(-60) * 1000)
    await watch.alarm()
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ fid: 'cR_9dXeY0kZ3eW8xL1aB2c', android: { priority: 'HIGH', collapse_key: 'live' } })
    expect(messages[0].notification).toBeUndefined()
    expect(card(messages[0])).toMatchObject({ key: 'k1', tone: 'ok', title: 'ICE 593 ab Frankfurt Hbf', text: 'Abfahrt 09:00, Gleis 7', timer: min(0) })
    // every minute while it shows
    expect(state.alarm()).toBe(min(-59) * 1000)

    vi.setSystemTime(min(-59) * 1000)
    await watch.alarm()
    expect(messages).toHaveLength(1)
  })

  it('puts its times on the clock of the device', async () => {
    vi.useFakeTimers({ now: min(-30) * 1000, toFake: ['Date'] })
    const { watch, messages } = setup()
    await watch.sync(sync({ live: { ...android, offset: 90 } }))
    await watch.alarm()
    expect(card(messages[0])).toMatchObject({ at: min(-30) - 90, timer: min(0) - 90, start: min(0) - 90 })
  })

  it('sends no reminders of its own while live, only what breaks the journey', async () => {
    vi.useFakeTimers({ now: min(36) * 1000, toFake: ['Date'] })
    const { watch, sent, messages } = setup()
    await watch.sync(sync({ live: android }))
    await watch.alarm()
    expect(sent).toEqual([])
    expect(card(messages[0])).toMatchObject({ title: 'Nächster Umstieg in Mannheim Hbf', text: 'Ankunft 09:40 · Weiter mit RE 4 um 09:50, Gleis 7' })

    // the connection cannot be made: that comes on its own too
    const late = journeyOf([
      ride('ice', 'ICE 593', stop('Frankfurt Hbf', min(0), { track: '7' }), stop('Mannheim Hbf', min(52), { scheduled: min(40) })),
      ride('re', 'RE 4', stop('Mannheim Hbf', min(50), { track: '7' }), stop('Karlsruhe Hbf', min(80))),
    ])
    const broken = setup()
    await broken.watch.sync(sync({ live: android, journey: { key: 'k1', journey: late, tail: null, incomplete: false, toLabel: 'Karlsruhe' } }))
    await broken.watch.alarm()
    expect(broken.sent.map((s) => s.title)).toEqual(['Anschluss in Mannheim Hbf gefährdet'])
    expect(card(broken.messages.find((m) => m.data?.live)!)).toMatchObject({ tone: 'alert', title: 'Anschluss in Mannheim Hbf gefährdet' })
  })

  it('without the live topic, or before the app could show it, sends the reminders as before', async () => {
    vi.useFakeTimers({ now: min(36) * 1000, toFake: ['Date'] })
    const off = setup()
    await off.watch.sync(sync({ live: android, topics: { live: false, changes: true, transfers: true, checkin: true, chat: true } }))
    await off.watch.alarm()
    expect(off.sent.map((s) => s.title)).toEqual(['In 4 min umsteigen in Mannheim Hbf'])
    expect(off.messages.filter(card)).toEqual([])

    const old = setup()
    await old.watch.sync(sync({ live: null }))
    await old.watch.alarm()
    expect(old.sent.map((s) => s.title)).toEqual(['In 4 min umsteigen in Mannheim Hbf'])
  })

  it('puts the card of a journey away that is gone', async () => {
    vi.useFakeTimers({ now: min(10) * 1000, toFake: ['Date'] })
    const { watch, messages } = setup()
    await watch.sync(sync({ live: android }))
    await watch.alarm()
    await watch.sync(sync({ live: android, journey: null }))
    await watch.alarm()
    expect(messages.map((m) => m.data)).toEqual([expect.objectContaining({ live: expect.any(String) }), { liveEnd: 'k1' }])
  })

  const TOKEN = 'ab'.repeat(32)
  const START = 'cd'.repeat(32)
  const ios = (over: Partial<NonNullable<WatchSync['live']>> = {}) => ({ offset: 0, activity: null, activityKey: null, start: START, ...over })

  it('starts the Live Activity on iOS by push, then updates it through its own token', async () => {
    vi.useFakeTimers({ now: min(-30) * 1000, toFake: ['Date'] })
    const { watch, messages, sent } = setup()
    await watch.sync(sync({ platform: 'ios', live: ios() }))
    await watch.alarm()
    expect(messages).toHaveLength(1)
    expect(messages[0].apns).toMatchObject({
      live_activity_token: START,
      headers: { 'apns-priority': '10' },
      payload: {
        aps: {
          event: 'start',
          'attributes-type': 'JourneyAttributes',
          attributes: { key: 'k1' },
          alert: { title: 'ICE 593 ab Frankfurt Hbf', body: 'Abfahrt 09:00, Gleis 7' },
          'content-state': { tone: 'ok', title: 'ICE 593 ab Frankfurt Hbf', timer: min(0), start: min(0) },
        },
      },
    })

    // no token yet: nothing more to send for a while
    vi.setSystemTime(min(-28) * 1000)
    await watch.alarm()
    expect(messages).toHaveLength(1)

    // the token comes in from the app
    expect(await watch.liveToken('other', TOKEN)).toBe(false)
    expect(await watch.liveToken('k1', TOKEN)).toBe(true)
    await watch.alarm()
    expect(messages).toHaveLength(2)
    expect(messages[1].apns).toMatchObject({ live_activity_token: TOKEN, payload: { aps: { event: 'update', 'stale-date': min(80) + 600 } } })
    expect(sent).toEqual([])
  })

  it('falls back to single notifications when a started Live Activity never says where it is', async () => {
    vi.useFakeTimers({ now: min(-30) * 1000, toFake: ['Date'] })
    const { watch, sent } = setup()
    await watch.sync(sync({ platform: 'ios', live: ios() }))
    await watch.alarm()
    vi.setSystemTime(min(36) * 1000)
    await watch.alarm()
    expect(sent.map((s) => s.title)).toEqual(['In 4 min umsteigen in Mannheim Hbf'])
  })

  it('ends the Live Activity on arrival, the last state staying a little', async () => {
    vi.useFakeTimers({ now: min(70) * 1000, toFake: ['Date'] })
    const { watch, messages } = setup()
    await watch.sync(sync({ platform: 'ios', live: ios({ activity: TOKEN, activityKey: 'k1' }) }))
    await watch.alarm()
    expect(messages[0].apns.payload.aps).toMatchObject({ event: 'update' })
    vi.setSystemTime(min(81) * 1000)
    await watch.alarm()
    expect(messages[1].apns).toMatchObject({
      live_activity_token: TOKEN,
      payload: { aps: { event: 'end', 'dismissal-date': min(90), 'content-state': { tone: 'done', title: 'Angekommen in Karlsruhe' } } },
    })
    vi.setSystemTime(min(91) * 1000)
    await watch.alarm()
    expect(messages).toHaveLength(2)
  })
})

describe('ChatRoom subscribers', () => {
  afterEach(() => vi.useRealTimers())

  it('tells every subscriber but the author, while they want to hear', async () => {
    vi.useFakeTimers({ now: 1000 * 1000, toFake: ['Date'] })
    const told: [string, string, string][] = []
    const background: Promise<unknown>[] = []
    const env = {
      JOURNEY_WATCHES: {
        idFromName: (n: string) => n,
        get: (device: string) => ({ chat: async (trip: string, m: ChatMessage) => void told.push([device, trip, m.text]) }),
      },
    }
    const state = { ...fakeState(), waitUntil: (p: Promise<unknown>) => void background.push(p) }
    const room = new ChatRoom(state as never, env as never)
    await room.subscribe('dev-a', 'author-a', 2000)
    await room.subscribe('dev-b', 'author-b', 1500)
    await room.subscribe('dev-c', 'author-c', 1200)
    await room.unsubscribe('dev-c')
    // the chat is forgotten a day later, subscribers too
    expect(state.alarm()).toBe((1000 + 24 * 3600) * 1000)

    await room.post({ trip: 'ice', author: 'author-a', name: 'Ana', text: 'Hallo' })
    await Promise.all(background.splice(0))
    expect(told).toEqual([['dev-b', 'ice', 'Hallo']])

    vi.setSystemTime(1600 * 1000)
    await room.post({ trip: 'ice', author: 'author-x', name: 'Xaver', text: 'Servus' })
    await Promise.all(background.splice(0))
    expect(told.slice(1)).toEqual([['dev-a', 'ice', 'Servus']])
  })
})
