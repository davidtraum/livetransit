import type { AllPaintProperties } from '@maplibre/maplibre-gl-style-spec'
import type { Map as MapLibreMap } from 'maplibre-gl'

/** Free, key-less vector tiles (OpenStreetMap data). */
export const BASE_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron'

export const LABEL_FONT = ['Noto Sans Bold']

/**
 * Turns the grey Positron style into a lighter, friendlier base:
 * fresh water and park colors, quieter roads, visible rail lines.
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

  paint('background', 'background-color', '#f8f8f6')
  paint('water', 'fill-color', '#c9ecff')
  paint('waterway', 'line-color', '#c9ecff')
  paint('park', 'fill-color', '#e4f7d4')
  paint('landcover_wood', 'fill-color', '#e4f5d6')
  paint('landuse_residential', 'fill-color', '#f1f1ee')
  paint('building', 'fill-color', '#ececea')
  paint('building', 'fill-outline-color', '#e2e2df')

  for (const id of ['railway', 'railway_transit', 'railway_service']) paint(id, 'line-color', '#d3d3d3')
  for (const id of ['railway_dashline', 'railway_transit_dashline', 'railway_service_dashline']) {
    paint(id, 'line-color', '#f8f8f6')
  }

  for (const l of map.getStyle().layers ?? []) {
    if (l.type === 'symbol' && l.id.startsWith('label_')) {
      paint(l.id, 'text-color', '#777777')
      paint(l.id, 'text-halo-color', '#ffffff')
      paint(l.id, 'text-halo-width', 1.5)
    }
  }

  hide('highway-shield')
  hide('road_shield')
  hide('highway-name-path')
}
