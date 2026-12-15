import { prepareSegment, sliceShape } from '../../shared/geo'
import { toModeGroup } from '../../shared/modes'
import { encodePolyline } from '../../shared/polyline'
import type { Vehicle, VehicleSegment, VehicleTile } from '../../shared/types'
import { DATA_ZOOMS, TILE_WINDOW_SECONDS, tileBounds, type Bounds } from '../../shared/tiles'
import { normalizeColor, toEpoch, Upstream, UpstreamError, type UpTripSegment } from './upstream'

interface Draft extends Vehicle {
  /** delay per segment, aligned with `segments` before sorting */
  delays: (number | null)[]
}

/**
 * Cuts a segment down to the stretch the vehicle covers inside the time window.
 * Long-distance hops can be 100+ km while a tile only needs a few minutes of it.
 * Times are adjusted so the position at any moment stays exactly the same.
 */
function trimToWindow(
  seg: VehicleSegment,
  windowStart: number,
  windowEnd: number,
  precision: number,
): VehicleSegment {
  const dur = seg.arr - seg.dep
  if (dur <= 0 || (seg.dep >= windowStart && seg.arr <= windowEnd)) return seg
  const f0 = Math.max(0, (windowStart - seg.dep) / dur)
  const f1 = Math.min(1, (windowEnd - seg.dep) / dur)
  const prepared = prepareSegment(seg, precision)
  const coords = sliceShape(prepared, f0 * prepared.length, f1 * prepared.length)
  const round = (t: number) => Math.round(t * 10) / 10
  return {
    ...seg,
    dep: round(seg.dep + f0 * dur),
    arr: round(seg.dep + f1 * dur),
    poly: encodePolyline(coords, precision),
  }
}

/** Groups upstream stop-to-stop segments into vehicles (one per trip). */
export function buildVehicles(
  input: UpTripSegment[],
  window: { start: number; end: number; precision: number },
): Vehicle[] {
  const byId = new Map<string, Draft>()
  const now = window.start

  for (const s of input) {
    if (!toModeGroup(s.mode)) continue
    const dep = toEpoch(s.departure)
    const arr = toEpoch(s.arrival)
    if (dep === null || arr === null || !s.polyline) continue
    if (arr < window.start || dep > window.end) continue
    const schedArr = toEpoch(s.scheduledArrival)
    const delay = s.realTime && schedArr !== null ? arr - schedArr : null

    for (const t of s.trips) {
      let v = byId.get(t.tripId)
      if (!v) {
        const line = (t.displayName || t.routeShortName || '').trim()
        v = {
          id: t.tripId,
          line: line || '?',
          mode: toModeGroup(s.mode, line)!,
          color: normalizeColor(s.routeColor),
          delay: null,
          segments: [],
          delays: [],
        }
        byId.set(t.tripId, v)
      }
      if (v.segments.some((x) => x.from === s.from.name && x.to === s.to.name)) continue
      const raw: VehicleSegment = { dep, arr, from: s.from.name, to: s.to.name, poly: s.polyline }
      v.segments.push(trimToWindow(raw, window.start, window.end, window.precision))
      v.delays.push(delay)
    }
  }

  const out: Vehicle[] = []
  for (const v of byId.values()) {
    const order = v.segments.map((_, i) => i).sort((a, b) => v.segments[a].dep - v.segments[b].dep)
    const segments: VehicleSegment[] = order.map((i) => v.segments[i])
    const delays = order.map((i) => v.delays[i])
    // delay of the segment that is active now, otherwise the next one, otherwise the last
    let idx = segments.findIndex((s) => s.arr >= now)
    if (idx === -1) idx = segments.length - 1
    out.push({ id: v.id, line: v.line, mode: v.mode, color: v.color, delay: delays[idx] ?? null, segments })
  }
  return out
}

function mergeVehicles(lists: Vehicle[][]): Vehicle[] {
  const byId = new Map<string, Vehicle>()
  for (const list of lists) {
    for (const v of list) {
      const existing = byId.get(v.id)
      if (!existing) {
        byId.set(v.id, { ...v, segments: [...v.segments] })
        continue
      }
      for (const s of v.segments) {
        if (!existing.segments.some((x) => x.dep === s.dep && x.arr === s.arr)) existing.segments.push(s)
      }
      existing.segments.sort((a, b) => a.dep - b.dep)
    }
  }
  return [...byId.values()]
}

/** Tiles known to exceed the upstream trip limit; asked for in quarters right away. */
const denseTiles = new Set<string>()
const MAX_DENSE_TILES = 5000

function quarters(b: Bounds): Bounds[] {
  const midLon = (b.west + b.east) / 2
  const midLat = (b.south + b.north) / 2
  return [
    { west: b.west, east: midLon, south: midLat, north: b.north },
    { west: midLon, east: b.east, south: midLat, north: b.north },
    { west: b.west, east: midLon, south: b.south, north: midLat },
    { west: midLon, east: b.east, south: b.south, north: midLat },
  ]
}

export async function loadTile(
  upstream: Upstream,
  z: number,
  x: number,
  y: number,
  bucket: number,
): Promise<VehicleTile> {
  const cfg = DATA_ZOOMS[z]
  const windowStart = bucket
  const windowEnd = bucket + TILE_WINDOW_SECONDS
  const tileKey = `${z}/${x}/${y}`

  const fetchBounds = async (b: Bounds): Promise<Vehicle[]> => {
    const segs = await upstream.tripSegments({
      ...b,
      zoom: cfg.upstreamZoom,
      precision: cfg.precision,
      start: windowStart,
      end: windowEnd,
    })
    return buildVehicles(segs, { start: windowStart, end: windowEnd, precision: cfg.precision })
  }
  const fetchQuarters = async (b: Bounds) => mergeVehicles(await Promise.all(quarters(b).map(fetchBounds)))

  const bounds = tileBounds(z, x, y)
  let vehicles: Vehicle[]
  if (denseTiles.has(tileKey)) {
    vehicles = await fetchQuarters(bounds)
  } else {
    try {
      vehicles = await fetchBounds(bounds)
    } catch (e) {
      // very dense areas exceed the upstream trip limit: split into quarters (and remember that)
      if (!(e instanceof UpstreamError && e.status === 422)) throw e
      if (denseTiles.size < MAX_DENSE_TILES) denseTiles.add(tileKey)
      vehicles = await fetchQuarters(bounds)
    }
  }
  return {
    z,
    x,
    y,
    precision: cfg.precision,
    generatedAt: Math.floor(Date.now() / 1000),
    windowStart,
    windowEnd,
    vehicles,
  }
}
