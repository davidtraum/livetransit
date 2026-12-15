/** Where to go: the exact spot of a stop if known, else its name for the search of the maps app. */
export interface NavTarget {
  name: string
  lat?: number | null
  lon?: number | null
}

/** The maps and navigation apps a walk to a stop can be handed to. */
export type NavApp = 'google' | 'apple' | 'citymapper' | 'here' | 'osm' | 'geo'

/** The platform the app runs on, as Capacitor names it ('web' in the browser). */
export type NavPlatform = 'ios' | 'android' | 'web'

interface Spot {
  lat: string
  lon: string
}

function spotOf(target: NavTarget): Spot | null {
  const { lat, lon } = target
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return { lat: lat.toFixed(6), lon: lon.toFixed(6) }
}

/**
 * A Google Maps link that routes on foot to a stop. With coordinates it leads to the very spot of the stop
 * (often the platform itself), else Google looks the station up by name. Opens the Maps app where installed.
 */
export function mapsNavLink(target: NavTarget): string {
  const spot = spotOf(target)
  const destination = spot ? `${spot.lat},${spot.lon}` : target.name
  const params = new URLSearchParams({ api: '1', destination, travelmode: 'walking' })
  return `https://www.google.com/maps/dir/?${params.toString()}`
}

/** Apple Maps on foot; opens the app on iPhone, iPad and Mac, the web version elsewhere. */
function appleLink(target: NavTarget, spot: Spot | null): string {
  const params = new URLSearchParams({ daddr: spot ? `${spot.lat},${spot.lon}` : target.name, dirflg: 'w' })
  if (spot) params.set('q', target.name)
  return `https://maps.apple.com/?${params.toString()}`
}

/** Citymapper from the current location; opens the app where installed. */
function citymapperLink(target: NavTarget, spot: Spot | null): string {
  const params = new URLSearchParams(
    spot ? { endcoord: `${spot.lat},${spot.lon}`, endname: target.name } : { endaddress: target.name },
  )
  return `https://citymapper.com/directions?${params.toString()}`
}

/** HERE WeGo on foot from the current location; needs the spot. */
function hereLink(target: NavTarget, spot: Spot): string {
  return `https://share.here.com/r/mylocation/${spot.lat},${spot.lon},${encodeURIComponent(target.name)}?m=w`
}

/** OpenStreetMap: a walking route to the spot (the start is filled in there), else a search by name. */
function osmLink(target: NavTarget, spot: Spot | null): string {
  if (!spot) return `https://www.openstreetmap.org/search?${new URLSearchParams({ query: target.name }).toString()}`
  return `https://www.openstreetmap.org/directions?engine=fossgis_osrm_foot&route=%3B${spot.lat}%2C${spot.lon}`
}

/** Android's geo: link – the system asks which installed app (OsmAnd, Organic Maps, Waze, …) should open it. */
function geoLink(target: NavTarget, spot: Spot | null): string {
  const query = spot ? `${spot.lat},${spot.lon}(${target.name})` : target.name
  return `geo:${spot ? `${spot.lat},${spot.lon}` : '0,0'}?q=${encodeURIComponent(query)}`
}

export interface NavOption {
  app: NavApp
  href: string
}

/**
 * The apps a walk to a stop can be opened in, the most likely first: Apple Maps leads on Apple devices,
 * Google Maps elsewhere. HERE needs the spot of the stop; the system's app chooser exists on Android only.
 */
export function navOptions(target: NavTarget, platform: NavPlatform, apple = platform === 'ios'): NavOption[] {
  const spot = spotOf(target)
  const google: NavOption = { app: 'google', href: mapsNavLink(target) }
  const appleMaps: NavOption = { app: 'apple', href: appleLink(target, spot) }
  const options: NavOption[] = apple ? [appleMaps, google] : [google, appleMaps]
  options.push({ app: 'citymapper', href: citymapperLink(target, spot) })
  if (spot) options.push({ app: 'here', href: hereLink(target, spot) })
  options.push({ app: 'osm', href: osmLink(target, spot) })
  if (platform === 'android') options.push({ app: 'geo', href: geoLink(target, spot) })
  return options
}
