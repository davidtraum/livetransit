/**
 * Vehicles are fetched per slippy-map tile so that the worker can cache one
 * response per tile and time bucket, shared by every client looking at that area.
 *
 * Only a few tile zoom levels exist. Each maps to an upstream zoom that
 * decides which vehicle classes are included:
 *   z5  -> long distance trains + coaches     (map zoom 5 - 7)
 *   z7  -> + regional trains and S-Bahn       (map zoom 7 - 10)
 *   z10 -> + U-Bahn, monorail, tram, bus,     (map zoom >= 10)
 *          trips of unknown kind
 */
export interface DataZoomConfig {
  /** zoom passed to the upstream API (controls which modes are returned) */
  upstreamZoom: number
  /** polyline precision requested upstream */
  precision: number
}

export const DATA_ZOOMS: Record<number, DataZoomConfig> = {
  5: { upstreamZoom: 6, precision: 3 },
  7: { upstreamZoom: 8, precision: 4 },
  10: { upstreamZoom: 11, precision: 5 },
}

/** Below this map zoom no vehicles are loaded at all (far too many). */
export const MIN_VEHICLE_ZOOM = 5

export function dataZoomFor(mapZoom: number): number | null {
  if (mapZoom < MIN_VEHICLE_ZOOM) return null
  if (mapZoom < 7) return 5
  if (mapZoom < 10) return 7
  return 10
}

export interface Bounds {
  west: number
  south: number
  east: number
  north: number
}

export function tileBounds(z: number, x: number, y: number): Bounds {
  const n = 2 ** z
  return {
    west: (x / n) * 360 - 180,
    east: ((x + 1) / n) * 360 - 180,
    north: tileLat(y, n),
    south: tileLat(y + 1, n),
  }
}

function tileLat(y: number, n: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI
}

export function lonLatToTile(lon: number, lat: number, z: number): { x: number; y: number } {
  const n = 2 ** z
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat))
  const x = Math.floor(((lon + 180) / 360) * n)
  const latRad = (clampedLat * Math.PI) / 180
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n)
  return { x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) }
}

function inTileRange(z: number, x: number, y: number): boolean {
  const n = 2 ** z
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < n && y < n
}

export function isValidTile(z: number, x: number, y: number): boolean {
  return z in DATA_ZOOMS && inTileRange(z, x, y)
}

/**
 * Stations come in z12 tiles (a few km across, up to ~300 stations in a big
 * city). They hardly ever change, so one tile is cached for a day.
 */
export const STOP_TILE_ZOOM = 12
/** From this map zoom on stations are loaded and drawn. */
export const MIN_STOP_ZOOM = 12

export function isValidStopTile(z: number, x: number, y: number): boolean {
  return z === STOP_TILE_ZOOM && inTileRange(z, x, y)
}

const METERS_PER_DEGREE_LAT = 111_320

/** Tiles of zoom `z` covering the square of `radius` meters around a point, the point's own tile first. */
export function tilesAround(lon: number, lat: number, radius: number, z: number): { x: number; y: number }[] {
  const dLat = radius / METERS_PER_DEGREE_LAT
  const dLon = radius / (METERS_PER_DEGREE_LAT * Math.max(0.01, Math.cos((lat * Math.PI) / 180)))
  const nw = lonLatToTile(lon - dLon, lat + dLat, z)
  const se = lonLatToTile(lon + dLon, lat - dLat, z)
  const center = lonLatToTile(lon, lat, z)
  const out: { x: number; y: number }[] = []
  for (let x = nw.x; x <= se.x; x++) {
    for (let y = nw.y; y <= se.y; y++) out.push({ x, y })
  }
  const d = (t: { x: number; y: number }) => (t.x - center.x) ** 2 + (t.y - center.y) ** 2
  return out.sort((a, b) => d(a) - d(b))
}

/**
 * Time buckets: every client in the same bucket gets the same cached tile.
 * One upstream call per tile and minute keeps us well inside the fair use of
 * the free data source; positions stay smooth because the app interpolates.
 */
export const TILE_BUCKET_SECONDS = 60
/** How far ahead each tile reaches; must exceed bucket + client refresh + slack. */
export const TILE_WINDOW_SECONDS = 240

export function currentBucket(nowSeconds: number): number {
  const s = Math.floor(nowSeconds)
  return s - (s % TILE_BUCKET_SECONDS)
}

/** Vehicle classes the upstream returns at each data zoom. */
export const MODES_AT_DATA_ZOOM: Record<number, ReadonlySet<string>> = {
  5: new Set(['longdistance', 'coach']),
  7: new Set(['longdistance', 'coach', 'regional', 'suburban']),
  10: new Set(['longdistance', 'coach', 'regional', 'suburban', 'subway', 'monorail', 'tram', 'bus', 'other']),
}
