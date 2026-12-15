#!/usr/bin/env node
/**
 * Records the data the store screenshots are made from: vehicles and stations
 * around a city center as the live API serves them right now, and one train
 * (the "hero") with its full trip, to check in, chat on and follow by GPS.
 *
 *   npm run screenshots:record                       # Köln Hbf
 *   npm run screenshots:record -- --lat 52.525 --lon 13.369 --name Berlin
 *
 * Best run in the daytime on a weekday: then the map is full. The hero is
 * made 12 minutes late (the chat in the screenshots talks about "+12 min"),
 * the rest stays as it was. Writes app/src/screenshots/data/scene.json.
 */
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { decodePolyline, encodePolyline } from '../../shared/polyline.ts'

const { values: args } = parseArgs({
  options: {
    lat: { type: 'string', default: '50.9430' },
    lon: { type: 'string', default: '6.9583' },
    name: { type: 'string', default: 'Köln' },
    api: { type: 'string', default: 'https://bahnpilot.com' },
  },
})

const CENTER = { lat: Number(args.lat), lon: Number(args.lon) }
const API = args.api.replace(/\/$/, '')
const OUT = fileURLToPath(new URL('../../app/src/screenshots/data/scene.json', import.meta.url))

/** vehicles are kept this far around the center (meters): the map scenes show less, also on tablets */
const KEEP_RADIUS = 5000
/** the hero is this close to the center at the moment the screenshots show */
const HERO_RADIUS = 2500
/** the delay of the hero, as the chat in the screenshots says */
const HERO_DELAY = 12 * 60
const VEHICLE_ZOOM = 10
const STOP_ZOOM = 12

async function get(path) {
  const res = await fetch(API + path, { headers: { accept: 'application/json' } })
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
  return res.json()
}

function tileOf(lon, lat, z) {
  const n = 2 ** z
  const r = (lat * Math.PI) / 180
  return {
    x: Math.floor(((lon + 180) / 360) * n),
    y: Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n),
  }
}

/** Tiles of zoom `z` covering `radius` meters around the center. */
function tilesAround(z, radius) {
  const dLat = radius / 111_320
  const dLon = radius / (111_320 * Math.cos((CENTER.lat * Math.PI) / 180))
  const nw = tileOf(CENTER.lon - dLon, CENTER.lat + dLat, z)
  const se = tileOf(CENTER.lon + dLon, CENTER.lat - dLat, z)
  const out = []
  for (let x = nw.x; x <= se.x; x++) for (let y = nw.y; y <= se.y; y++) out.push({ z, x, y })
  return out
}

function meters([lon, lat]) {
  const dx = (lon - CENTER.lon) * 111_320 * Math.cos((CENTER.lat * Math.PI) / 180)
  const dy = (lat - CENTER.lat) * 111_320
  return Math.hypot(dx, dy)
}

const nearCenter = (poly, precision, radius) => decodePolyline(poly, precision).some((p) => meters(p) <= radius)

/** The point `share` of the way along a polyline. */
function pointAlong(poly, precision, share) {
  const pts = decodePolyline(poly, precision)
  const legs = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], (p[1] - pts[i][1]) * 1.6))
  let rest = share * legs.reduce((a, b) => a + b, 0)
  for (let i = 0; i < legs.length; i++) {
    if (rest <= legs[i]) return pts[i].map((c, k) => c + (pts[i + 1][k] - c) * (legs[i] ? rest / legs[i] : 0))
    rest -= legs[i]
  }
  return pts.at(-1)
}

/* ---- vehicles and stations around the center ---- */

const now = (await get('/api/health')).time
const vehicleTiles = {}
for (const { z, x, y } of tilesAround(VEHICLE_ZOOM, KEEP_RADIUS)) {
  const tile = await get(`/api/vehicles/${z}/${x}/${y}`)
  tile.vehicles = tile.vehicles.filter((v) => v.segments.some((s) => nearCenter(s.poly, tile.precision, KEEP_RADIUS)))
  vehicleTiles[`${z}/${x}/${y}`] = tile
}
const stopTiles = {}
for (const { z, x, y } of tilesAround(STOP_ZOOM, KEEP_RADIUS)) stopTiles[`${z}/${x}/${y}`] = await get(`/api/stops/${z}/${x}/${y}`)

const tiles = Object.values(vehicleTiles)
const windowStart = Math.max(...tiles.map((t) => t.windowStart))
const windowEnd = Math.min(...tiles.map((t) => t.windowEnd))
console.log(`${tiles.reduce((n, t) => n + t.vehicles.length, 0)} vehicles, ${Object.values(stopTiles).reduce((n, t) => n + t.stops.length, 0)} stations`)

/* ---- the hero: a train near the center, on its way with a few stops ahead ---- */

const candidates = []
for (const tile of tiles) {
  for (const v of tile.vehicles) {
    if (!['regional', 'suburban'].includes(v.mode) || v.delay === null) continue
    if (!candidates.some((c) => c.id === v.id)) candidates.push(v)
  }
}
// S-Bahn first: short hops in the city, the map shows where it runs
candidates.sort((a, b) => (a.mode === b.mode ? 0 : a.mode === 'suburban' ? -1 : 1))

/** The moment the screenshots show: the hero halfway between two stations, inside the window of the tiles. */
function sceneTimeFor(trip) {
  for (let t = Math.max(now, windowStart) + 20; t <= windowEnd - 60; t += 5) {
    const i = trip.segments.findIndex((s) => s.dep <= t && t <= s.arr)
    if (i < 2 || i > trip.stops.length - 5) continue
    const s = trip.segments[i]
    const share = (t - s.dep) / (s.arr - s.dep)
    if (s.arr - s.dep < 90 || share < 0.3 || share > 0.6) continue
    if (meters(pointAlong(s.poly, trip.precision, share)) <= HERO_RADIUS) return { time: Math.round(t), hop: i }
  }
  return null
}

/** The trip `delay` seconds late at every stop, as the chat says; where a stop has no timetable, by `shift`. */
function delayed(trip, delay, shift) {
  const late = (planned, actual) => (planned !== null ? planned + delay : actual === null ? null : actual + shift)
  const stops = trip.stops.map((s) => ({ ...s, arr: late(s.scheduledArr, s.arr), dep: late(s.scheduledDep, s.dep) }))
  // segments[i] runs from stops[i] to stops[i + 1]
  const segments = trip.segments.map((seg, i) => ({
    ...seg,
    dep: stops[i]?.dep ?? stops[i]?.arr ?? seg.dep + shift,
    arr: stops[i + 1]?.arr ?? stops[i + 1]?.dep ?? seg.arr + shift,
  }))
  return { ...trip, stops, segments }
}

let hero = null
for (const v of candidates) {
  const trip = await get(`/api/trip?id=${encodeURIComponent(v.id)}`)
  if (!trip.realtime || trip.cancelled || !trip.headsign || trip.stops.length < 8) continue
  const next = trip.stops.find((s) => (s.arr ?? s.dep ?? 0) > now && s.scheduledArr !== null && s.arr !== null)
  if (!next) continue
  const late = delayed(trip, HERO_DELAY, HERO_DELAY - (next.arr - next.scheduledArr))
  const scene = sceneTimeFor(late)
  if (!scene) continue
  hero = { trip: late, ...scene }
  break
}
if (!hero) throw new Error('No train found to check in on; try again in a minute or at another time of day.')

const { trip, time, hop } = hero
console.log(`hero: ${trip.line} → ${trip.headsign}, between ${trip.stops[hop].name} and ${trip.stops[hop + 1].name}`)

// on the map, the hero runs on its late trip as well
for (const tile of tiles) {
  const v = tile.vehicles.find((x) => x.id === trip.id)
  if (!v) continue
  v.delay = HERO_DELAY
  v.segments = trip.segments.map((s) => ({ ...s, poly: encodePolyline(decodePolyline(s.poly, trip.precision), tile.precision) }))
}

const boardIndex = Math.max(0, hop - 2)
const alightIndex = Math.min(trip.stops.length - 1, hop + 4)

/* ---- the connection at the end of the ride: a few minutes left despite the delay ---- */

const RAIL_FIRST = ['suburban', 'regional', 'subway', 'tram', 'longdistance', 'bus', 'coach', 'monorail']
const alight = trip.stops[alightIndex]
let connection = null
if (alight.id) {
  const events = []
  let cursor = null
  for (let page = 0; page < 3 && (page === 0 || cursor); page++) {
    const board = await get(`/api/stoptimes?${new URLSearchParams({ id: alight.id, kind: 'departures', ...(cursor ? { cursor } : {}) })}`)
    events.push(...board.events)
    cursor = board.nextCursor
  }
  const fits = events
    .filter((e) => !e.cancelled && e.tripId !== trip.id && e.line !== trip.line)
    .filter((e) => e.scheduled - alight.scheduledArr >= 8 * 60 && e.time - alight.arr >= 3 * 60 && e.time - alight.arr <= 9 * 60)
    .sort((a, b) => RAIL_FIRST.indexOf(a.mode) - RAIL_FIRST.indexOf(b.mode) || Math.abs(a.time - alight.arr - 300) - Math.abs(b.time - alight.arr - 300))
  for (const e of fits) {
    const next = await get(`/api/trip?id=${encodeURIComponent(e.tripId)}`)
    const board = next.stops.findIndex((s) => s.scheduledDep === e.scheduled && Math.abs(s.lat - alight.lat) + Math.abs(s.lon - alight.lon) < 0.01)
    if (board < 0 || board > next.stops.length - 3) continue
    connection = { trip: next, boardIndex: board, alightIndex: Math.min(next.stops.length - 1, board + 4) }
    console.log(`connection: ${next.line} → ${next.headsign} at ${alight.name}`)
    break
  }
}
if (!connection) console.log('no connection found: the ride ends at the alighting stop')

const scene = {
  name: args.name,
  recordedAt: now,
  /** what the screenshots show as "now" */
  time,
  center: [CENTER.lon, CENTER.lat],
  vehicleTiles,
  stopTiles,
  /** checked in two stations back, getting off a few stations on */
  hero: { trip, boardIndex, alightIndex },
  /** where the journey goes on, or null */
  connection,
}

await writeFile(OUT, JSON.stringify(scene))
console.log(`written ${OUT}`)
