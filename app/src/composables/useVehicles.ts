import { positionAt, prepareSegment, type PreparedSegment, type VehiclePosition } from '@shared/geo'
import { Glides, type NewData } from '@shared/glide'
import { MODE_PRIORITY } from '@shared/modes'
import type { LonLat } from '@shared/polyline'
import { secondsUntil } from '@shared/route'
import { currentBucket, DATA_ZOOMS, dataZoomFor, lonLatToTile, MODES_AT_DATA_ZOOM, TILE_BUCKET_SECONDS } from '@shared/tiles'
import type { ModeGroup, VehicleTile } from '@shared/types'
import type { LngLatBounds, Map as MapLibreMap } from 'maplibre-gl'
import { reactive, ref, watch } from 'vue'
import { ApiError, fetchTile } from '@/lib/api'
import { serverNow } from '@/lib/clock'
import { pillImageId } from '@/lib/pills'
import { gpsPlacement, gpsPosition, gpsVehicles, NO_ROUTE, onGpsMove } from './useGps'

export interface LiveVehicle {
  id: string
  line: string
  mode: ModeGroup
  color: string | null
  delay: number | null
  segments: PreparedSegment[]
  /** window start of the newest tile data we have for it */
  windowStart: number
}

interface TileState {
  key: string
  z: number
  x: number
  y: number
  /** bucket of the last successful load, 0 = never */
  bucket: number
  controller: AbortController | null
  failures: number
  retryAt: number
}

/** Hard cap on tiles per viewport; far-away ones are skipped on huge screens. */
const MAX_TILES = 24
/** Tiles loading at the same time. Keeps bursts (e.g. at every new time bucket) small. */
const MAX_PARALLEL = 4
/** Set when the server says the data source is busy: no tile requests until then. */
let pausedUntil = 0
/** Drop vehicles whose data was not refreshed for this long (left the viewport). */
const STALE_AFTER = TILE_BUCKET_SECONDS * 4

// Plain (non-reactive) maps: they change many times per second.
const vehicles = new Map<string, LiveVehicle>()
const tiles = new Map<string, TileState>()

/** Lets vehicles glide instead of jump when newer data moves them, and wait instead of going back (see shared/glide). */
const glides = new Glides()
// also when shared GPS moves them: a new fix, or back to the estimate once nobody shares it
onGpsMove(
  (id, before, after) => glides.start(id, before, after, performance.now()),
  (id, now) => drawTime(id, now),
)
/** A drawn position farther than this from a vehicle's new route is not on it: it glides over instead of waiting. */
const ON_ROUTE_METERS = 100
/** The selected vehicle, once it is drawn from its own trip details: newer map data must not move it. */
let detailedId: string | null = null

/*
 * Search coverage. When zoomed out, the map only loads coarse tiles (long
 * distance / regional), so a search for "S1" or "Bus 100" would find nothing.
 * While the search is open we additionally load the finer tile levels around
 * the map center: the same cached /api/vehicles tiles, a 3x3 block per level,
 * at most once per time bucket, and only after the viewport tiles.
 */
const SEARCH_RING = 1
/** Search coverage ends this long after the last keystroke if nobody closes it. */
const SEARCH_TTL_MS = 90_000
let searchUntil = 0
let searchCenter: { lat: number; lon: number } | null = null
/** Bumped whenever new vehicle data arrived, so open search results can refresh. */
export const vehicleDataVersion = ref(0)

export const visibleCount = ref(0)
export const loadingCount = ref(0)
export const loadError = ref(false)
/** The data source is rate limiting us; vehicles keep moving on the data we have. */
export const serverBusy = ref(false)
export const currentDataZoom = ref<number | null>(null)

const FILTER_KEY = 'livetransit.hiddenModes'
export const hiddenModes = reactive(new Set<ModeGroup>(readHiddenModes()))
watch(hiddenModes, () => localStorage.setItem(FILTER_KEY, JSON.stringify([...hiddenModes])))

function readHiddenModes(): ModeGroup[] {
  try {
    return JSON.parse(localStorage.getItem(FILTER_KEY) ?? '[]')
  } catch {
    return []
  }
}

export function getVehicle(id: string): LiveVehicle | undefined {
  return vehicles.get(id)
}

/**
 * Where a vehicle is at `at` on the route `segs`: shared GPS from people on board
 * (as of `now`) wins over the timetable.
 */
export function positionOn(id: string, segs: readonly PreparedSegment[], at: number, now = serverNow()): VehiclePosition | null {
  const route = segs as PreparedSegment[]
  const p = gpsPosition(id, segs, now, at) ?? positionAt(route, at)
  // a vehicle drawn ahead (see drawTime) can reach past the end of its known data
  return p ?? (at !== now ? positionAt(route, now) : null)
}

/** Where a vehicle is now. */
function currentPosition(v: LiveVehicle, now: number): VehiclePosition | null {
  return positionOn(v.id, v.segments, now, now)
}

/**
 * The moment a vehicle is drawn for: now, or a few seconds of its run later
 * while it waits for newer data that has it further back (see shared/glide).
 */
export function drawTime(id: string, now = serverNow()): number {
  return now + glides.lead(id, performance.now())
}

/** A vehicle's new data for `Glides.change`: the route `segs`, placed by shared GPS if anybody on board shares it. */
function newData(id: string, segs: readonly PreparedSegment[], now: number): NewData {
  return {
    position: (at) => positionOn(id, segs, at, now)?.pos ?? null,
    secondsUntil: (p) => {
      const g = segs.length ? gpsPlacement(id, segs, now) : null
      // drawn at a raw fix: not on the route
      if (g && g.lag === null) return null
      // shared GPS runs the vehicle `lag` seconds behind the timetable
      return secondsUntil(segs, p, now - (g?.lag ?? 0), ON_ROUTE_METERS)
    },
  }
}

/** Tiles covering the viewport (+ a margin), nearest to the center first. */
function wantedTiles(map: MapLibreMap): { key: string; z: number; x: number; y: number }[] {
  const z = dataZoomFor(map.getZoom())
  currentDataZoom.value = z
  if (z === null) return []
  const b = map.getBounds()
  const padLon = (b.getEast() - b.getWest()) * 0.15
  const padLat = (b.getNorth() - b.getSouth()) * 0.15
  const tl = lonLatToTile(b.getWest() - padLon, b.getNorth() + padLat, z)
  const br = lonLatToTile(b.getEast() + padLon, b.getSouth() - padLat, z)
  const c = map.getCenter()
  const center = lonLatToTile(c.lng, c.lat, z)

  const out: { key: string; z: number; x: number; y: number; d: number }[] = []
  for (let x = tl.x; x <= br.x; x++) {
    for (let y = tl.y; y <= br.y; y++) {
      out.push({ key: `${z}/${x}/${y}`, z, x, y, d: (x - center.x) ** 2 + (y - center.y) ** 2 })
    }
  }
  out.sort((a, b2) => a.d - b2.d)
  return out.slice(0, MAX_TILES)
}

/** Finer tiles around the search center (only levels the viewport does not load already). */
function searchTiles(viewZoom: number | null): { key: string; z: number; x: number; y: number }[] {
  if (!searchCenter || Date.now() > searchUntil) return []
  const out: { key: string; z: number; x: number; y: number; d: number }[] = []
  for (const z of Object.keys(DATA_ZOOMS).map(Number)) {
    if (viewZoom !== null && z <= viewZoom) continue
    const c = lonLatToTile(searchCenter.lon, searchCenter.lat, z)
    const n = 2 ** z
    for (let dx = -SEARCH_RING; dx <= SEARCH_RING; dx++) {
      for (let dy = -SEARCH_RING; dy <= SEARCH_RING; dy++) {
        const x = c.x + dx
        const y = c.y + dy
        if (x < 0 || y < 0 || x >= n || y >= n) continue
        out.push({ key: `${z}/${x}/${y}`, z, x, y, d: dx * dx + dy * dy })
      }
    }
  }
  // center tiles of every level first, then the rings
  out.sort((a, b) => a.d - b.d)
  return out
}

/** Starts (or refreshes) loading finer tiles around `center` for the search. */
export function startSearchCoverage(center: { lat: number; lon: number }) {
  searchCenter = center
  searchUntil = Date.now() + SEARCH_TTL_MS
  scheduleTick?.()
}

export function stopSearchCoverage() {
  searchCenter = null
  searchUntil = 0
  scheduleTick?.()
}

function ingest(tile: VehicleTile) {
  const now = serverNow()
  const nowMs = performance.now()
  /**
   * Newer times (e.g. a changed delay) can move a vehicle: it glides over from where it was,
   * or waits there when they have it further back.
   */
  const changed = (id: string, before: VehiclePosition | null, segs: PreparedSegment[]) => {
    if (before) glides.change(id, before.pos, newData(id, segs, now), now, nowMs)
  }
  for (const v of tile.vehicles) {
    const existing = vehicles.get(v.id)
    if (existing && existing.windowStart > tile.windowStart) continue
    // where the old data has it at the moment it is drawn for
    const before = existing && v.id !== detailedId ? positionOn(v.id, existing.segments, now + glides.lead(v.id, nowMs), now) : null
    const segments = v.segments.map((s) => prepareSegment(s, tile.precision))
    if (existing && existing.windowStart === tile.windowStart) {
      // same time window from a neighbouring tile: add the hops we did not have yet
      for (const s of segments) {
        if (!existing.segments.some((e) => e.dep === s.dep && e.arr === s.arr)) existing.segments.push(s)
      }
      existing.segments.sort((a, b) => a.dep - b.dep)
      if (v.delay !== null) existing.delay = v.delay
      changed(v.id, before, existing.segments)
      continue
    }
    vehicles.set(v.id, {
      id: v.id,
      line: v.line,
      mode: v.mode,
      color: v.color,
      delay: v.delay,
      segments,
      windowStart: tile.windowStart,
    })
    changed(v.id, before, segments)
  }
}

async function loadTile(st: TileState) {
  st.controller = new AbortController()
  loadingCount.value++
  try {
    const tile = await fetchTile(st.z, st.x, st.y, st.controller.signal)
    st.bucket = tile.windowStart
    st.failures = 0
    loadError.value = false
    serverBusy.value = false
    // an older window means the server fell back to its last good tile: ask again later, not every tick
    if (tile.windowStart < currentBucket(serverNow())) st.retryAt = Date.now() + 10_000
    ingest(tile)
    vehicleDataVersion.value++
    onDataChanged?.()
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
    if (e instanceof ApiError && (e.status === 503 || e.status === 429)) {
      // busy upstream: everybody waits, not just this tile
      pausedUntil = Date.now() + (e.retryAfter ?? 20) * 1000
      serverBusy.value = true
      return
    }
    st.failures++
    // back off: 2s, 4s, 8s ... max 30s
    st.retryAt = Date.now() + Math.min(30_000, 1000 * 2 ** st.failures)
    loadError.value = true
  } finally {
    st.controller = null
    loadingCount.value--
    // start the next waiting tile right away
    scheduleTick?.()
  }
}

let scheduleTick: (() => void) | null = null

let onDataChanged: (() => void) | null = null

/** Keeps the tiles of the current viewport loaded and fresh. Returns a stop function. */
export function startVehicleLoading(map: MapLibreMap, onChange: () => void): () => void {
  onDataChanged = onChange

  const tick = () => {
    const wanted = wantedTiles(map)
    const keys = new Set(wanted.map((t) => t.key))
    // search tiles come after the viewport, so the map itself always fills in first
    for (const t of searchTiles(currentDataZoom.value)) {
      if (keys.has(t.key)) continue
      keys.add(t.key)
      wanted.push(t)
    }
    for (const [key, st] of tiles) {
      if (!keys.has(key)) {
        st.controller?.abort()
        tiles.delete(key)
      }
    }
    const bucket = currentBucket(serverNow())
    let inFlight = [...tiles.values()].filter((st) => st.controller).length
    const paused = Date.now() < pausedUntil
    // `wanted` is sorted center-first, so the middle of the screen fills in first
    for (const t of wanted) {
      let st = tiles.get(t.key)
      if (!st) {
        st = { ...t, bucket: 0, controller: null, failures: 0, retryAt: 0 }
        tiles.set(t.key, st)
      }
      if (paused || inFlight >= MAX_PARALLEL) continue
      if (st.controller || st.bucket >= bucket || Date.now() < st.retryAt) continue
      inFlight++
      void loadTile(st)
    }
    collectGarbage()
  }
  let pending = false
  scheduleTick = () => {
    if (pending) return
    pending = true
    queueMicrotask(() => {
      pending = false
      tick()
    })
  }

  let debounce: ReturnType<typeof setTimeout> | undefined
  const onMove = () => {
    clearTimeout(debounce)
    debounce = setTimeout(tick, 150)
  }
  map.on('moveend', onMove)
  const interval = setInterval(tick, 2500)
  const onVisible = () => document.visibilityState === 'visible' && tick()
  document.addEventListener('visibilitychange', onVisible)
  tick()

  return () => {
    map.off('moveend', onMove)
    clearInterval(interval)
    clearTimeout(debounce)
    document.removeEventListener('visibilitychange', onVisible)
    scheduleTick = null
    for (const st of tiles.values()) st.controller?.abort()
    tiles.clear()
  }
}

function collectGarbage() {
  const now = serverNow()
  for (const [id, v] of vehicles) {
    if (now - v.windowStart > STALE_AFTER || positionAt(v.segments, now) === null) vehicles.delete(id)
  }
  glides.prune(performance.now())
}

export function isModeShown(mode: ModeGroup): boolean {
  const z = currentDataZoom.value
  if (z === null || hiddenModes.has(mode)) return false
  return MODES_AT_DATA_ZOOM[z]?.has(mode) ?? false
}

export interface VehicleFeatureProps {
  id: string
  mode: ModeGroup
  line: string
  icon: string
  prio: number
  /** placed by the GPS of people checked in on board */
  live: boolean
}

/** Current positions as GeoJSON, limited to the (padded) viewport. */
export function vehicleFeatures(
  bounds: LngLatBounds,
  excludeId: string | null,
): GeoJSON.FeatureCollection<GeoJSON.Point, VehicleFeatureProps> {
  const now = serverNow()
  const nowMs = performance.now()
  const padLon = (bounds.getEast() - bounds.getWest()) * 0.5
  const padLat = (bounds.getNorth() - bounds.getSouth()) * 0.5
  const west = bounds.getWest() - padLon
  const east = bounds.getEast() + padLon
  const south = bounds.getSouth() - padLat
  const north = bounds.getNorth() + padLat

  const features: GeoJSON.Feature<GeoJSON.Point, VehicleFeatureProps>[] = []
  let inView = 0
  const add = (id: string, mode: ModeGroup, line: string, raw: LonLat, live: boolean) => {
    const pos = glides.apply(id, raw, nowMs)
    const [lon, lat] = pos
    if (lon < west || lon > east || lat < south || lat > north) return
    if (bounds.contains(pos)) inView++
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: pos },
      properties: { id, mode, line, icon: pillImageId(mode, line), prio: MODE_PRIORITY[mode], live },
    })
  }
  for (const v of vehicles.values()) {
    if (v.id === excludeId || !isModeShown(v.mode)) continue
    // a bit ahead of its data while it waits for newer data that has it further back
    const at = now + glides.lead(v.id, nowMs)
    const gps = gpsPosition(v.id, v.segments, now, at)
    const p = gps ?? positionAt(v.segments, at) ?? (at !== now ? positionAt(v.segments, now) : null)
    if (p) add(v.id, v.mode, v.line, p.pos, !!gps)
  }
  // shared GPS of vehicles the timetable data has lost (e.g. running late past its last known stop)
  for (const g of gpsVehicles()) {
    if (g.trip === excludeId || vehicles.has(g.trip) || !isModeShown(g.mode)) continue
    const p = gpsPosition(g.trip, NO_ROUTE, now)
    if (p) add(g.trip, g.mode, g.line, p.pos, true)
  }
  visibleCount.value = inView + (excludeId && (vehicles.has(excludeId) || gpsPosition(excludeId, NO_ROUTE, now)) ? 1 : 0)
  return { type: 'FeatureCollection', features }
}

/** Where the map data puts a vehicle at `at` (default: now), without smoothing (see `drawnPosition`). */
export function vehiclePosition(id: string, at?: number): VehiclePosition | null {
  const now = serverNow()
  return positionOn(id, vehicles.get(id)?.segments ?? NO_ROUTE, at ?? now, now)
}

/** Where to draw a vehicle whose data puts it at `pos` (at its `drawTime`): still gliding after a change of its data. */
export function drawnPosition(id: string, pos: LonLat): LonLat {
  return glides.apply(id, pos, performance.now())
}

/**
 * The data a vehicle is drawn from changes to the route `segs`: its trip details, or the map data again.
 * `before`: where the old data has it at its `drawTime`. It glides over, or waits where it is if the new
 * data has it further back.
 */
export function redrawVehicle(id: string, before: LonLat, segs: readonly PreparedSegment[]) {
  const now = serverNow()
  glides.change(id, before, newData(id, segs, now), now, performance.now())
}

/** Marks the vehicle drawn from its own trip details (null = none), so map tiles leave its glide alone. */
export function setDetailedVehicle(id: string | null) {
  detailedId = id
}

export interface VehicleSearchHit {
  vehicle: LiveVehicle
  nextStop: string | null
  distance: number
}

/** Good enough at city scale: equirectangular distance in meters. */
function metersBetween(pos: [number, number], near: { lat: number; lon: number }): number {
  const dx = (pos[0] - near.lon) * Math.cos((near.lat * Math.PI) / 180)
  const dy = pos[1] - near.lat
  return Math.sqrt(dx * dx + dy * dy) * 111_195
}

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, '')

/** Finds loaded vehicles by line name, closest to `near` first. */
export function searchVehicles(query: string, near: { lat: number; lon: number }, limit = 5): VehicleSearchHit[] {
  const q = normalize(query)
  if (!q) return []
  const now = serverNow()
  const hits: (VehicleSearchHit & { score: number })[] = []
  for (const v of vehicles.values()) {
    const line = normalize(v.line)
    if (!line.startsWith(q)) continue
    const p = currentPosition(v, now)
    if (!p) continue
    const distance = metersBetween(p.pos, near)
    hits.push({
      vehicle: v,
      nextStop: v.segments[p.segment]?.to ?? null,
      distance,
      score: (line === q ? 0 : 1e7) + distance,
    })
  }
  hits.sort((a, b) => a.score - b.score)
  return hits.slice(0, limit)
}

/** Loaded vehicles within `radius` meters of `near`, closest first (e.g. to find the one you are sitting in). */
export function nearbyVehicles(near: { lat: number; lon: number }, radius = 2000, limit = 15): VehicleSearchHit[] {
  const now = serverNow()
  const hits: VehicleSearchHit[] = []
  for (const v of vehicles.values()) {
    const p = currentPosition(v, now)
    if (!p) continue
    const distance = metersBetween(p.pos, near)
    if (distance > radius) continue
    hits.push({ vehicle: v, nextStop: v.segments[p.segment]?.to ?? null, distance })
  }
  hits.sort((a, b) => a.distance - b.distance)
  return hits.slice(0, limit)
}
