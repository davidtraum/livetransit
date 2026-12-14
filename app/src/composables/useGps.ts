import { gpsPositionAt, placeGps, type GpsPlacement } from '@shared/checkin'
import { distance, positionAt, type PreparedSegment, type VehiclePosition } from '@shared/geo'
import type { LonLat } from '@shared/polyline'
import type { GpsFix, GpsVehicle } from '@shared/types'
import { ref } from 'vue'
import { fetchGps } from '@/lib/api'
import { serverNow } from '@/lib/clock'

/*
 * Positions shared by people checked in on a vehicle. As soon as one person on
 * board shares their GPS, it replaces the timetable-interpolated position:
 * on the map, in the live view and for the camera that follows the vehicle.
 * Once nobody has sent a fix for a minute (or the last one checked out), the
 * vehicle goes back to its estimated position. Either way it glides, not jumps.
 */

const POLL_MS = 5000
/** Cached placements not asked for this long (seconds) belong to vehicles no longer drawn. */
const FORGET_AFTER = 30

/** From the server, by trip id. */
let feed = new Map<string, GpsVehicle>()
let feedLoaded = false
/** This device's own check-in, used right away instead of waiting for the next feed. */
let own: GpsVehicle | null = null
/** Bumped whenever the shared positions change. */
export const gpsVersion = ref(0)

interface Cached {
  segs: readonly PreparedSegment[]
  segCount: number
  version: number
  at: number
  placement: GpsPlacement | null
}
const placements = new Map<string, Cached>()
/** Vehicles somebody just started to share: drawn at their estimated position until now. */
let appeared = new Set<string>()

/** For vehicles without any route data: only the raw fixes can be shown. */
export const NO_ROUTE: readonly PreparedSegment[] = []

/** A shared fix this close to the own one is taken to be the own one, sent a moment ago. */
const OWN_ECHO_METERS = 300

type MoveListener = (id: string, before: LonLat, after: LonLat) => void
/** The moment a vehicle is drawn for, given the current time (see shared/glide: a bit ahead while it waits for its data). */
type DrawTime = (id: string, now: number) => number
let onMove: MoveListener = () => undefined
let drawTimeOf: DrawTime = (_, now) => now

/**
 * Called when shared GPS puts a vehicle elsewhere than a moment ago: a new fix,
 * the first one, or the last one gone (old, or checked out) so that it is back
 * at its estimated position. Both positions are for the same moment, the one
 * `drawTime` says the vehicle is drawn for, so it can glide over instead of jumping.
 */
export function onGpsMove(listener: MoveListener, drawTime: DrawTime = (_, now) => now) {
  onMove = listener
  drawTimeOf = drawTime
}

/** Where a vehicle is at `now`: placed by shared GPS, or estimated without it. */
function placedAt(segs: readonly PreparedSegment[], g: GpsPlacement | null, now: number): VehiclePosition | null {
  return g ? gpsPositionAt(segs, g, now) : positionAt(segs as PreparedSegment[], now)
}

export function gpsVehicle(id: string): GpsVehicle | undefined {
  const shared = feed.get(id)
  if (!own || own.trip !== id) return shared
  // the feed also carries this device's last report (without telling which one): drop it,
  // so one person on board does not count as two
  const mine = own.fixes[0]
  const others = [...(shared?.fixes ?? [])]
  let echo = -1
  others.forEach((f, i) => {
    const d = distance([f.lon, f.lat], [mine.lon, mine.lat])
    if (d <= OWN_ECHO_METERS && (echo < 0 || d < distance([others[echo].lon, others[echo].lat], [mine.lon, mine.lat]))) echo = i
  })
  if (echo >= 0) others.splice(echo, 1)
  return { ...own, fixes: [mine, ...others] }
}

/** How the shared fixes place the vehicle on the given route; null = nobody is sharing. */
export function gpsPlacement(id: string, segs: readonly PreparedSegment[], now = serverNow()): GpsPlacement | null {
  // the common case, asked for every vehicle on every frame
  if (!feed.has(id) && own?.trip !== id && !placements.has(id)) return null
  const c = placements.get(id)
  const sameRoute = !!c && c.segs === segs && c.segCount === segs.length
  // fixes only change with the feed; the time only matters for dropping old ones
  if (c && sameRoute && c.version === gpsVersion.value && now - c.at < 2) return c.placement
  const v = gpsVehicle(id)
  const placement = v ? placeGps(segs, v.fixes, now) : null
  // how it was placed a moment ago; undefined = not known (another route, not drawn before)
  const just = appeared.delete(id)
  const was = c ? (sameRoute ? c.placement : undefined) : just ? null : undefined
  if (was !== undefined && (was || placement)) {
    const at = drawTimeOf(id, now)
    const before = placedAt(segs, was, at)
    const after = placedAt(segs, placement, at)
    if (before && after) onMove(id, before.pos, after.pos)
  }
  // nobody shares it any more: back to the common case once it has glided over
  if (v) placements.set(id, { segs, segCount: segs.length, version: gpsVersion.value, at: now, placement })
  else placements.delete(id)
  return placement
}

/**
 * GPS-based position of a vehicle at `at` (by the fixes shared until `now`),
 * or null when nobody on board shares theirs.
 */
export function gpsPosition(id: string, segs: readonly PreparedSegment[], now = serverNow(), at = now): VehiclePosition | null {
  const g = gpsPlacement(id, segs, now)
  return g ? gpsPositionAt(segs, g, at) : null
}

/** Vehicles with fresh GPS fixes (also those the timetable data does not know about any more). */
export function gpsVehicles(): GpsVehicle[] {
  const ids = new Set(feed.keys())
  if (own) ids.add(own.trip)
  return [...ids].map(gpsVehicle).filter((v): v is GpsVehicle => !!v)
}

/** The own check-in's newest fix; null removes it. */
export function setOwnFix(meta: Omit<GpsVehicle, 'fixes'> | null, fix: GpsFix | null) {
  if (meta && fix && own?.trip !== meta.trip && !feed.has(meta.trip)) appeared.add(meta.trip)
  own = meta && fix ? { ...meta, fixes: [fix] } : null
  gpsVersion.value++
}

let timer: ReturnType<typeof setTimeout> | undefined
let controller: AbortController | null = null

async function poll() {
  clearTimeout(timer)
  if (document.visibilityState !== 'visible') return
  controller?.abort()
  controller = new AbortController()
  try {
    const res = await fetchGps(controller.signal)
    const before = feed
    feed = new Map(res.vehicles.map((v) => [v.trip, v]))
    // new in the feed: drawn at their estimated position until now (not yet drawn at all with the first feed)
    appeared = new Set(feedLoaded ? res.vehicles.map((v) => v.trip).filter((id) => !before.has(id) && own?.trip !== id) : [])
    feedLoaded = true
    // vehicles that left the feed keep theirs until asked once more, so they glide back to their estimate
    const now = serverNow()
    for (const [id, c] of placements) if (now - c.at > FORGET_AFTER) placements.delete(id)
    gpsVersion.value++
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
    // keep the last feed; its fixes age out on their own
  }
  timer = setTimeout(poll, POLL_MS)
}

const onVisibility = () => document.visibilityState === 'visible' && void poll()

/** Keeps the shared positions fresh while the app is visible. Returns a stop function. */
export function startGpsFeed(): () => void {
  document.addEventListener('visibilitychange', onVisibility)
  void poll()
  return () => {
    document.removeEventListener('visibilitychange', onVisibility)
    clearTimeout(timer)
    controller?.abort()
  }
}
