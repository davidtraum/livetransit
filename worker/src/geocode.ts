import { distance } from '../../shared/geo'
import { toModeGroup } from '../../shared/modes'
import { placeRank } from '../../shared/places'
import type { ModeGroup, PlaceMatch } from '../../shared/types'
import type { UpMatch } from './upstream'

/** Stops closer than this with the same idea of a name are treated as one. */
const DUPLICATE_RADIUS_M = 250

/**
 * How many matches we ask the upstream geocoder for. It ranks exact words
 * above prefixes, so for "düssel" a café called "Düssel-Café" beats
 * "Düsseldorf Hbf"; asking for more lets stations that are still being typed
 * make it into the list.
 */
export const UPSTREAM_RESULTS = 30

/** How many matches the app gets: stations first, then stops, then the rest. */
export const MAX_RESULTS = 10

function coord(v: unknown, max: number): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) && Math.abs(n) <= max ? n : null
}

/**
 * Where the user is, for biasing and sorting the search: the position the app
 * sent (GPS), else the rough location of the IP address that Cloudflare
 * attaches to every request. Rounded to ~10 km so nearby users share cache
 * entries and no exact position is kept.
 */
export function searchOrigin(
  url: URL,
  cf: { latitude?: unknown; longitude?: unknown } | undefined,
): { lat: number; lon: number } | null {
  let lat = coord(url.searchParams.get('lat'), 90)
  let lon = coord(url.searchParams.get('lon'), 180)
  if (lat === null || lon === null) {
    lat = coord(cf?.latitude, 90)
    lon = coord(cf?.longitude, 180)
  }
  if (lat === null || lon === null) return null
  return { lat: Number(lat.toFixed(1)), lon: Number(lon.toFixed(1)) }
}

/**
 * Distance bands (meters) for sorting search results by how far they are from
 * the user. Within a band the upstream relevance order is kept, so a better
 * match a few kilometers further away is not pushed below a worse one.
 */
const DISTANCE_BANDS = [15_000, 50_000, 150_000, 500_000, 1_500_000]

function band(m: number): number {
  const i = DISTANCE_BANDS.findIndex((b) => m < b)
  return i === -1 ? DISTANCE_BANDS.length : i
}

/** Nearest first (by band), keeping the given order inside a band. */
export function sortByDistance(places: PlaceMatch[], from: { lat: number; lon: number }): PlaceMatch[] {
  return places
    .map((p, i) => ({ p, i, b: band(distance([from.lon, from.lat], [p.lon, p.lat])) }))
    .sort((a, b) => a.b - b.b || a.i - b.i)
    .map((x) => x.p)
}

export function toPlaceMatches(
  matches: UpMatch[],
  near?: { lat: number; lon: number },
  limit = MAX_RESULTS,
): PlaceMatch[] {
  const places = matches.map((m): PlaceMatch => {
    const areas = m.areas ?? []
    const area = areas.find((a) => a.default) ?? areas[areas.length - 1]
    const modes = [...new Set((m.modes ?? []).map((mode) => toModeGroup(mode)).filter((g): g is ModeGroup => g !== null))]
    return {
      id: m.id,
      name: m.name,
      type: m.type,
      lat: m.lat,
      lon: m.lon,
      area: area && area.name !== m.name ? area.name : null,
      modes,
    }
  })

  // several feeds describe the same station: keep the one that knows the most modes
  const stops = places.filter((p) => p.type === 'STOP').sort((a, b) => b.modes.length - a.modes.length)
  const keptStops: PlaceMatch[] = []
  for (const s of stops) {
    const dup = keptStops.some((k) => distance([k.lon, k.lat], [s.lon, s.lat]) < DUPLICATE_RADIUS_M)
    if (!dup) keptStops.push(s)
  }
  const keep = new Set(keptStops)

  // stations, then other stops, then everything else (each in upstream relevance order)
  const ordered = places
    .filter((p) => p.type !== 'STOP' || keep.has(p))
    .map((p, i) => ({ p, i, r: placeRank(p) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.p)
  return near ? sortByDistance(ordered, near) : ordered
}
