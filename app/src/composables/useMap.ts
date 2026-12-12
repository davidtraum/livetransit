import type { Map as MapLibreMap } from 'maplibre-gl'
import { ref, shallowRef } from 'vue'

/** The single map instance, available once the style has loaded. */
export const mapInstance = shallowRef<MapLibreMap | null>(null)

/** Space covered by overlays (bottom sheet / side panel), used as camera padding. */
export const overlayInset = ref({ bottom: 0, left: 0 })

export interface SearchPin {
  lon: number
  lat: number
  name: string
}
export const searchPin = shallowRef<SearchPin | null>(null)

export function mapCenter(): { lat: number; lon: number } {
  const c = mapInstance.value?.getCenter()
  return c ? { lat: c.lat, lon: c.lng } : { lat: 51.1, lon: 10.4 }
}

export function flyTo(lon: number, lat: number, zoom?: number) {
  const map = mapInstance.value
  if (!map) return
  map.flyTo({ center: [lon, lat], zoom: zoom ?? Math.max(map.getZoom(), 14), speed: 1.6, essential: true })
}
