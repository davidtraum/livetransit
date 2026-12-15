import { positionAt, prepareSegment, type PreparedSegment } from '@shared/geo'
import { TILE_BUCKET_SECONDS, TILE_WINDOW_SECONDS } from '@shared/tiles'
import type { ChatFeed, ChatMessage, GpsFeed, GpsFix } from '@shared/types'
import type { SceneData } from './scene'

/*
 * Everything the app gets from outside, made up for the screenshots: the clock
 * stands at the recorded moment, the API answers from the recorded data, the
 * device storage starts empty and the GPS sits on the train you are checked in to.
 * Each frame gets its own of all that, so several screenshots can run side by side.
 */

/** Device storage in memory: nothing leaks between the frames, nothing stays after a reload. */
export function installMemoryStorage(initial: Record<string, string>) {
  const items = new Map(Object.entries(initial))
  const storage: Storage = {
    get length() {
      return items.size
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (i) => [...items.keys()][i] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, String(value)),
  }
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true })
}

/** The clock runs from `epochSeconds` on. */
export function installClock(epochSeconds: number) {
  const Real = Date
  const offset = epochSeconds * 1000 - Real.now()
  const now = () => Real.now() + offset
  globalThis.Date = new Proxy(Real, {
    construct: (target, args) => (args.length ? Reflect.construct(target, args) : new target(now())),
    apply: () => new Real(now()).toString(),
    get: (target, prop, receiver) => (prop === 'now' ? now : Reflect.get(target, prop, receiver)),
  })
}

const seconds = () => Date.now() / 1000

/** Where the hero is now, by its own trip data. */
const heroPosition = (segs: PreparedSegment[]) => positionAt(segs, seconds())

/** Your own tag in the chat: marks your messages. */
export const ME = 'me'

export interface ChatLine {
  name: string
  text: string
  /** null = you */
  author: string | null
  level?: number
  /** seconds before now */
  ago: number
}

/** The answers of the API from the recorded data, and the device GPS on board the hero. */
export function installApi(scene: SceneData, chat: ChatLine[]) {
  const trip = scene.hero.trip
  const segs = trip.segments.map((s) => prepareSegment(s, trip.precision))
  const realFetch = window.fetch.bind(window)

  /** others on board share their GPS too: a few fixes around the train */
  function gps(): GpsFeed {
    const p = heroPosition(segs)
    const t = seconds()
    const fixes: GpsFix[] = p
      ? [
          { dLon: 0.00004, dLat: -0.00002, acc: 9, age: 2 },
          { dLon: -0.00003, dLat: 0.00003, acc: 14, age: 4 },
          { dLon: 0.00001, dLat: 0.00004, acc: 11, age: 7 },
        ].map((f) => ({ lon: p.pos[0] + f.dLon, lat: p.pos[1] + f.dLat, acc: f.acc, time: t - f.age }))
      : []
    return {
      generatedAt: t,
      vehicles: fixes.length ? [{ trip: trip.id, line: trip.line, mode: trip.mode, color: trip.color, fixes }] : [],
    }
  }

  function chatFeed(after: number): ChatFeed {
    const t = seconds()
    const messages: ChatMessage[] = chat.map((m, i) => ({
      seq: i + 1,
      author: m.author ?? ME,
      name: m.name,
      text: m.text,
      time: Math.floor(t - m.ago),
      ...(m.level ? { level: m.level } : {}),
    }))
    // the others in the chat are the ones sharing their GPS (see `gps`)
    const sharing = [...new Set(messages.map((m) => m.author).filter((a) => a !== ME))]
    return { trip: trip.id, messages: messages.filter((m) => m.seq > after), latest: messages.length, gps: sharing }
  }

  function answer(url: URL, method: string): unknown {
    const path = url.pathname.replace(/^.*?\/api\//, '/api/')
    const tile = path.match(/^\/api\/(vehicles|stops)\/(\d+)\/(\d+)\/(\d+)$/)
    if (tile) {
      const [, kind, z, x, y] = tile
      const key = `${z}/${x}/${y}`
      if (kind === 'stops') return scene.stopTiles[key] ?? { z: +z, x: +x, y: +y, stops: [] }
      const bucket = Math.floor(seconds() / TILE_BUCKET_SECONDS) * TILE_BUCKET_SECONDS
      return (
        scene.vehicleTiles[key] ?? {
          z: +z,
          x: +x,
          y: +y,
          precision: 5,
          generatedAt: seconds(),
          windowStart: bucket,
          windowEnd: bucket + TILE_WINDOW_SECONDS,
          vehicles: [],
        }
      )
    }
    switch (path) {
      case '/api/health':
        return { ok: true, time: seconds() }
      case '/api/trip':
        return [trip, scene.connection?.trip].find((x) => x && x.id === url.searchParams.get('id'))
      case '/api/gps':
        return gps()
      case '/api/chat':
        if (method === 'GET') return chatFeed(Number(url.searchParams.get('after') ?? 0))
        return undefined
      case '/api/checkin':
        return { ok: true, accepted: true }
      case '/api/checkin/claim':
      case '/api/checkin/end':
        return { ok: true }
      case '/api/auth/config':
        return { googleClientId: null, googleIosClientId: null }
      case '/api/geocode':
        return []
      default:
        return undefined
    }
  }

  window.fetch = async (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(href, location.href)
    if (!url.pathname.includes('/api/')) return realFetch(input, init)
    const body = answer(url, (init?.method ?? 'GET').toUpperCase())
    const status = body === undefined ? 404 : 200
    return new Response(JSON.stringify(body ?? { error: 'not in the screenshot data' }), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }

  installGps(scene, segs)
}

/** The device's GPS: on board the hero, a fresh fix every second. */
function installGps(scene: SceneData, segs: PreparedSegment[]) {
  const watches = new Map<number, ReturnType<typeof setInterval>>()
  let nextId = 1

  function fix(): GeolocationPosition {
    const p = heroPosition(segs)
    const [lon, lat] = p?.pos ?? scene.center
    const coords = {
      latitude: lat,
      longitude: lon,
      accuracy: 6,
      altitude: null,
      altitudeAccuracy: null,
      heading: p?.bearing ?? null,
      speed: p?.speed ?? null,
    }
    return { coords: { ...coords, toJSON: () => coords }, timestamp: Date.now(), toJSON: () => ({ coords, timestamp: Date.now() }) } as GeolocationPosition
  }

  const geolocation: Geolocation = {
    getCurrentPosition: (ok) => void setTimeout(() => ok(fix()), 50),
    watchPosition: (ok) => {
      const id = nextId++
      setTimeout(() => ok(fix()), 50)
      watches.set(id, setInterval(() => ok(fix()), 1000))
      return id
    },
    clearWatch: (id) => {
      clearInterval(watches.get(id))
      watches.delete(id)
    },
  }
  Object.defineProperty(navigator, 'geolocation', { value: geolocation, configurable: true })
}
