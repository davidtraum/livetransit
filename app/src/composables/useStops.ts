import { RAIL_MODE_GROUPS } from '@shared/modes'
import { nearestStops, type NearbyStop } from '@shared/nearby'
import { lonLatToTile, MIN_STOP_ZOOM, STOP_TILE_ZOOM, tilesAround } from '@shared/tiles'
import type { ModeGroup, StopMarker } from '@shared/types'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { watch } from 'vue'
import { ApiError, fetchStopTile } from '@/lib/api'
import { hiddenModes } from './useVehicles'

/*
 * Stations change maybe once a day, so a tile is loaded once and kept. The
 * worker and the browser cache them too, which makes panning back cheap.
 */
const MAX_PARALLEL = 2
/** Tiles kept in memory; the oldest ones outside the viewport go first. */
const MAX_CACHED_TILES = 60
/** Hard cap on tiles per viewport (huge screens). */
const MAX_WANTED = 16

interface TileState {
  stops: StopMarker[] | null
  controller: AbortController | null
  failures: number
  retryAt: number
  usedAt: number
}

const tiles = new Map<string, TileState>()
/** Every known station by id, from tiles and from search results. */
const known = new Map<string, StopMarker>()
let pausedUntil = 0

export function getStop(id: string): StopMarker | undefined {
  return known.get(id)
}

/** Lets the map and the sheet show a station before its tile or details have loaded (e.g. picked in the search). */
export function rememberStop(stop: StopMarker) {
  if (!known.has(stop.id)) known.set(stop.id, stop)
}

/**
 * Stations within `radius` meters of a point, nearest first. Takes the tiles the
 * map already has; the others come from the worker (and the browser cache).
 * Rejects only when not a single tile could be loaded.
 */
export async function findNearbyStops(
  pos: { lat: number; lon: number },
  radius: number,
  limit: number,
  signal?: AbortSignal,
): Promise<NearbyStop[]> {
  const loaded = await Promise.allSettled(
    tilesAround(pos.lon, pos.lat, radius, STOP_TILE_ZOOM).map(async ({ x, y }) => {
      const have = tiles.get(`${x}/${y}`)?.stops
      if (have) return have
      const tile = await fetchStopTile(STOP_TILE_ZOOM, x, y, signal)
      for (const s of tile.stops) known.set(s.id, s)
      return tile.stops
    }),
  )
  if (loaded.every((r) => r.status === 'rejected')) throw (loaded[0] as PromiseRejectedResult).reason
  return nearestStops(
    loaded.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])),
    pos,
    radius,
    limit,
  )
}

export const isRailStop = (modes: readonly ModeGroup[]) => modes.some((m) => RAIL_MODE_GROUPS.has(m))

export interface StopFeatureProps {
  id: string
  name: string
  rail: boolean
  importance: number
}

function features(): GeoJSON.FeatureCollection<GeoJSON.Point, StopFeatureProps> {
  const seen = new Set<string>()
  const out: GeoJSON.Feature<GeoJSON.Point, StopFeatureProps>[] = []
  for (const t of tiles.values()) {
    for (const s of t.stops ?? []) {
      if (seen.has(s.id)) continue
      seen.add(s.id)
      // with all its vehicle classes filtered out a station is just clutter
      if (s.modes.every((m) => hiddenModes.has(m))) continue
      out.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
        properties: { id: s.id, name: s.name, rail: isRailStop(s.modes), importance: s.importance },
      })
    }
  }
  return { type: 'FeatureCollection', features: out }
}

function wantedTiles(map: MapLibreMap): string[] {
  if (map.getZoom() < MIN_STOP_ZOOM) return []
  const b = map.getBounds()
  const tl = lonLatToTile(b.getWest(), b.getNorth(), STOP_TILE_ZOOM)
  const br = lonLatToTile(b.getEast(), b.getSouth(), STOP_TILE_ZOOM)
  const c = map.getCenter()
  const center = lonLatToTile(c.lng, c.lat, STOP_TILE_ZOOM)
  const out: { key: string; d: number }[] = []
  for (let x = tl.x; x <= br.x; x++) {
    for (let y = tl.y; y <= br.y; y++) {
      out.push({ key: `${x}/${y}`, d: (x - center.x) ** 2 + (y - center.y) ** 2 })
    }
  }
  return out
    .sort((a, b) => a.d - b.d)
    .slice(0, MAX_WANTED)
    .map((t) => t.key)
}

/** Keeps the stations of the viewport loaded; `onChange` gets the map data whenever it changed. */
export function startStopLoading(
  map: MapLibreMap,
  onChange: (data: GeoJSON.FeatureCollection<GeoJSON.Point, StopFeatureProps>) => void,
): () => void {
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  const publish = () => onChange(features())

  async function load(key: string, st: TileState) {
    const [x, y] = key.split('/').map(Number)
    st.controller = new AbortController()
    try {
      const tile = await fetchStopTile(STOP_TILE_ZOOM, x, y, st.controller.signal)
      st.stops = tile.stops
      st.failures = 0
      for (const s of tile.stops) known.set(s.id, s)
      publish()
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
      if (e instanceof ApiError && (e.status === 503 || e.status === 429)) {
        pausedUntil = Date.now() + (e.retryAfter ?? 20) * 1000
      } else {
        st.failures++
        st.retryAt = Date.now() + Math.min(60_000, 2000 * 2 ** st.failures)
      }
      clearTimeout(retryTimer)
      retryTimer = setTimeout(tick, Math.max(pausedUntil, st.retryAt) - Date.now() + 50)
    } finally {
      st.controller = null
      tick()
    }
  }

  function tick() {
    const wanted = wantedTiles(map)
    const wantedSet = new Set(wanted)
    const now = Date.now()
    let inFlight = 0
    for (const [key, st] of tiles) {
      if (st.controller && !wantedSet.has(key)) {
        st.controller.abort()
        st.controller = null
      }
      if (st.controller) inFlight++
    }
    for (const key of wanted) {
      let st = tiles.get(key)
      if (!st) {
        st = { stops: null, controller: null, failures: 0, retryAt: 0, usedAt: now }
        tiles.set(key, st)
      }
      st.usedAt = now
      if (st.stops || st.controller || now < st.retryAt || now < pausedUntil || inFlight >= MAX_PARALLEL) continue
      inFlight++
      void load(key, st)
    }
    evict(wantedSet)
  }

  function evict(wanted: Set<string>) {
    if (tiles.size <= MAX_CACHED_TILES) return
    const old = [...tiles.entries()].filter(([k]) => !wanted.has(k)).sort((a, b) => a[1].usedAt - b[1].usedAt)
    for (const [key, st] of old) {
      if (tiles.size <= MAX_CACHED_TILES) break
      st.controller?.abort()
      tiles.delete(key)
    }
  }

  let debounce: ReturnType<typeof setTimeout> | undefined
  const onMove = () => {
    clearTimeout(debounce)
    debounce = setTimeout(tick, 200)
  }
  map.on('moveend', onMove)
  const stopWatch = watch(hiddenModes, publish)
  tick()

  return () => {
    map.off('moveend', onMove)
    clearTimeout(debounce)
    clearTimeout(retryTimer)
    stopWatch()
    for (const st of tiles.values()) st.controller?.abort()
  }
}
