/** Where to go: the exact spot of a stop if known, else its name for the search of the maps app. */
export interface NavTarget {
  name: string
  lat?: number | null
  lon?: number | null
}

/**
 * A Google Maps link that routes on foot to a stop. With coordinates it leads to the very spot of the stop
 * (often the platform itself), else Google looks the station up by name. Opens the Maps app where installed.
 */
export function mapsNavLink(target: NavTarget): string {
  const hasSpot = target.lat != null && target.lon != null && Number.isFinite(target.lat) && Number.isFinite(target.lon)
  const destination = hasSpot ? `${target.lat!.toFixed(6)},${target.lon!.toFixed(6)}` : target.name
  const params = new URLSearchParams({ api: '1', destination, travelmode: 'walking' })
  return `https://www.google.com/maps/dir/?${params.toString()}`
}
