import { distance } from '../../shared/geo'
import { toModeGroup } from '../../shared/modes'
import type { ModeGroup, PlaceMatch } from '../../shared/types'
import type { UpMatch } from './upstream'

/** Stops closer than this with the same idea of a name are treated as one. */
const DUPLICATE_RADIUS_M = 250

export function toPlaceMatches(matches: UpMatch[]): PlaceMatch[] {
  const places = matches.map((m): PlaceMatch => {
    const areas = m.areas ?? []
    const area = areas.find((a) => a.default) ?? areas[areas.length - 1]
    const modes = [...new Set((m.modes ?? []).map(toModeGroup).filter((g): g is ModeGroup => g !== null))]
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

  // stops first (in upstream relevance order), then everything else
  const ordered = places.filter((p) => keep.has(p))
  ordered.push(...places.filter((p) => p.type !== 'STOP'))
  return ordered
}
