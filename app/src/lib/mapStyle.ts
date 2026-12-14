import type { AllPaintProperties } from '@maplibre/maplibre-gl-style-spec'
import type { Map as MapLibreMap } from 'maplibre-gl'

/** Free, key-less vector tiles (OpenStreetMap data). */
export const BASE_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron'

export const LABEL_FONT = ['Noto Sans Bold']

/**
 * Tunes the grey Positron style into a quiet base for the colored vehicles:
 * muted water and park colors, quieter roads, visible rail lines.
 */
export function brightenBaseStyle(map: MapLibreMap) {
  const paint = <K extends keyof AllPaintProperties>(layer: string, prop: K, value: AllPaintProperties[K]) => {
    if (map.getLayer(layer)) map.setPaintProperty(layer, prop, value)
  }
  const hide = (prefix: string) => {
    for (const l of map.getStyle().layers ?? []) {
      if (l.id.startsWith(prefix)) map.setLayoutProperty(l.id, 'visibility', 'none')
    }
  }

  paint('background', 'background-color', '#f6f6f4')
  paint('water', 'fill-color', '#d5e4ee')
  paint('waterway', 'line-color', '#d5e4ee')
  paint('park', 'fill-color', '#e5eedf')
  paint('landcover_wood', 'fill-color', '#e3ecdd')
  paint('landuse_residential', 'fill-color', '#efefec')
  paint('building', 'fill-color', '#e9e9e6')
  paint('building', 'fill-outline-color', '#dfdfdb')

  for (const id of ['railway', 'railway_transit', 'railway_service']) paint(id, 'line-color', '#d3d3d3')
  for (const id of ['railway_dashline', 'railway_transit_dashline', 'railway_service_dashline']) {
    paint(id, 'line-color', '#f6f6f4')
  }

  for (const l of map.getStyle().layers ?? []) {
    if (l.type === 'symbol' && l.id.startsWith('label_')) {
      paint(l.id, 'text-color', '#6f757b')
      paint(l.id, 'text-halo-color', '#ffffff')
      paint(l.id, 'text-halo-width', 1.5)
    }
  }

  hide('highway-shield')
  hide('road_shield')
  hide('highway-name-path')
}
