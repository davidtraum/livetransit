import { distance } from '../../shared/geo'
import { MODE_PRIORITY, toModeGroup } from '../../shared/modes'
import type { ModeGroup, StopBoard, StopEvent, StopEventKind, StopInfo, StopLine, StopMarker } from '../../shared/types'
import { toEpoch, type UpPlace, type UpStopDetails, type UpStopTimes } from './upstream'

const RAIL: ReadonlySet<ModeGroup> = new Set(['longdistance', 'regional', 'suburban', 'subway'])
/**
 * Other feeds list big stations again under their own name ("Francfort sur le
 * Main" next to "Frankfurt (Main) Hauptbahnhof"). A rail-only station this close
 * to a busier one that already has its modes is such a copy.
 */
const DUPLICATE_RADIUS_M = 250
/** Line lists only make sense where lines have short names people know. */
const LINE_MODES: ReadonlySet<ModeGroup> = new Set(['regional', 'suburban', 'subway', 'tram', 'bus'])
const MAX_LINE_NAME = 8

const round = (v: number, digits: number) => Number(v.toFixed(digits))

export function modeGroups(modes: string[] | undefined): ModeGroup[] {
  const groups = new Set<ModeGroup>()
  for (const m of modes ?? []) {
    const g = toModeGroup(m)
    if (g) groups.add(g)
  }
  return [...groups].sort((a, b) => MODE_PRIORITY[b] - MODE_PRIORITY[a])
}

export function buildStopMarkers(places: UpPlace[]): StopMarker[] {
  const stops = places
    .map(
      (p): StopMarker => ({
        id: p.stopId ?? '',
        name: p.name,
        lat: round(p.lat, 5),
        lon: round(p.lon, 5),
        modes: modeGroups(p.modes),
        importance: Number((p.importance ?? 0).toPrecision(3)),
      }),
    )
    // ride sharing, ferries, ...: nothing we could show on the board
    .filter((s) => s.id && s.modes.length > 0)
    .sort((a, b) => b.importance - a.importance)

  const kept: StopMarker[] = []
  for (const s of stops) {
    const railOnly = s.modes.every((m) => RAIL.has(m))
    const duplicate =
      railOnly &&
      kept.some(
        (k) => s.modes.every((m) => k.modes.includes(m)) && distance([k.lon, k.lat], [s.lon, s.lat]) < DUPLICATE_RADIUS_M,
      )
    if (!duplicate) kept.push(s)
  }
  return kept
}

const lineOrder = new Intl.Collator('de', { numeric: true })

export function buildStopInfo(details: UpStopDetails): StopInfo {
  const p = details.place
  const seen = new Set<string>()
  const lines: StopLine[] = []
  for (const r of details.routes) {
    const mode = toModeGroup(r.mode)
    const name = r.routeShortName?.trim() ?? ''
    if (!mode || !LINE_MODES.has(mode) || !name || name.length > MAX_LINE_NAME) continue
    const key = `${mode}|${name}`
    if (seen.has(key)) continue
    seen.add(key)
    lines.push({ mode, name })
  }
  lines.sort((a, b) => MODE_PRIORITY[b.mode] - MODE_PRIORITY[a.mode] || lineOrder.compare(a.name, b.name))
  return {
    id: p.stopId ?? '',
    name: p.name,
    lat: round(p.lat, 5),
    lon: round(p.lon, 5),
    modes: modeGroups([...(p.modes ?? []), ...details.routes.map((r) => r.mode)]),
    lines,
  }
}

const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

export function buildStopBoard(stopId: string, kind: StopEventKind, res: UpStopTimes, now: number): StopBoard {
  const departures = kind === 'departures'
  const events: StopEvent[] = []
  const seen = new Set<string>()
  for (const st of res.stopTimes) {
    const mode = toModeGroup(st.mode)
    if (!mode) continue
    const p = st.place
    // first stop has no arrival for passengers, last stop no departure
    if ((departures ? p.pickupType : p.dropoffType) === 'NOT_ALLOWED') continue
    const actual = toEpoch(departures ? p.departure : p.arrival)
    const scheduled = toEpoch(departures ? p.scheduledDeparture : p.scheduledArrival) ?? actual
    if (actual === null || scheduled === null) continue

    const line = st.displayName || st.routeShortName || st.tripShortName || ''
    const direction = (departures ? st.headsign || st.tripTo?.name : st.tripFrom?.name) ?? ''
    // the same trip from two feeds (e.g. an EC in the German and the Swiss data)
    const key = `${normalize(line)}|${scheduled}|${normalize(direction)}`
    if (seen.has(key)) continue
    seen.add(key)

    const track = p.track ?? p.scheduledTrack ?? null
    events.push({
      tripId: st.tripId,
      line,
      mode,
      direction,
      time: actual,
      scheduled,
      realtime: st.realTime,
      track,
      trackChanged: !!p.track && !!p.scheduledTrack && p.track !== p.scheduledTrack,
      cancelled: !!(p.cancelled || st.cancelled || st.tripCancelled),
    })
  }
  events.sort((a, b) => a.time - b.time || a.scheduled - b.scheduled)
  return { stopId, kind, events, nextCursor: res.nextPageCursor || null, generatedAt: now }
}
