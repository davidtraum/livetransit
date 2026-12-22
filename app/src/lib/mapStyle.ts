import type { AllPaintProperties } from '@maplibre/maplibre-gl-style-spec'
import type { AddLayerObject, Map as MapLibreMap } from 'maplibre-gl'
import type { Theme } from '@/composables/useTheme'

/** Free, key-less vector tiles (OpenStreetMap data). */
export const BASE_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron'

export const LABEL_FONT = ['Noto Sans Bold']

/** Colors of what the app draws on the map itself: stations, routes, labels, outlines. */
export interface MapColors {
  ink: string
  /** around lines, dots, badges and labels, and inside rings: sets them off from the map */
  casing: string
  /** bus and tram stops */
  stop: string
  stopText: string
  /** second line of a label */
  note: string
  /** what is behind you on a journey */
  pastLine: string
  pastRing: string
  pastChange: string
  pastDot: string
  pastText: string
}

export const MAP_COLORS: Record<Theme, MapColors> = {
  light: {
    ink: '#23272b',
    casing: '#ffffff',
    stop: '#9a9a9a',
    stopText: '#8a8a8a',
    note: '#5f6870',
    pastLine: '#d4d4d4',
    pastRing: '#c4c4c4',
    pastChange: '#b4b4b4',
    pastDot: '#9aa0a6',
    pastText: '#979ea5',
  },
  dark: {
    ink: '#e8eaed',
    casing: '#14171a',
    stop: '#7f878f',
    stopText: '#8f979f',
    note: '#abb2b9',
    pastLine: '#474e55',
    pastRing: '#5a6269',
    pastChange: '#666e76',
    pastDot: '#6c747c',
    pastText: '#7f878f',
  },
}

type ColorProp = Extract<keyof AllPaintProperties, `${string}-color`>
/** layer of the base map → its colors */
type BaseColors = Record<string, Partial<Record<ColorProp, string>>>

const line = (color: string) => ({ 'line-color': color })
const fill = (color: string) => ({ 'fill-color': color })
const text = (color: string, halo: string) => ({ 'text-color': color, 'text-halo-color': halo })

/**
 * Tunes the grey Positron style into a quiet base for the colored vehicles. Light: muted water and
 * park colors, visible rail lines, everything else as it is. Dark: every layer gets its own color.
 */
const BASE_COLORS: Record<Theme, BaseColors> = {
  light: {
    background: { 'background-color': '#f6f6f4' },
    water: fill('#d5e4ee'),
    waterway: line('#d5e4ee'),
    park: fill('#e5eedf'),
    landcover_wood: fill('#e3ecdd'),
    landuse_residential: fill('#efefec'),
    building: { 'fill-color': '#e9e9e6', 'fill-outline-color': '#dfdfdb' },
    railway: line('#d3d3d3'),
    railway_transit: line('#d3d3d3'),
    railway_service: line('#d3d3d3'),
    railway_dashline: line('#f6f6f4'),
    railway_transit_dashline: line('#f6f6f4'),
    railway_service_dashline: line('#f6f6f4'),
  },
  dark: {
    background: { 'background-color': '#181b1f' },
    water: fill('#14283a'),
    waterway: line('#14283a'),
    park: fill('#1c2821'),
    landcover_wood: fill('#1b2620'),
    landcover_ice_shelf: fill('#262b30'),
    landcover_glacier: fill('#262b30'),
    landuse_residential: fill('#1d2125'),
    building: { 'fill-color': '#22262b', 'fill-outline-color': '#2a2f34' },
    'aeroway-taxiway': line('#2a2f35'),
    'aeroway-runway-casing': line('#2a2f35'),
    'aeroway-area': fill('#22262b'),
    'aeroway-runway': line('#30363c'),
    road_area_pier: fill('#181b1f'),
    road_pier: line('#181b1f'),
    highway_path: line('#262b30'),
    highway_minor: line('#2a2f35'),
    tunnel_motorway_casing: line('#24292e'),
    tunnel_motorway_inner: line('#2a2f35'),
    highway_major_casing: line('#1f2327'),
    highway_major_inner: line('#343a41'),
    highway_major_subtle: line('#2a2f35'),
    highway_motorway_casing: line('#1f2327'),
    highway_motorway_inner: line('#3a4149'),
    highway_motorway_subtle: line('#2f353b'),
    highway_motorway_bridge_casing: line('#1f2327'),
    highway_motorway_bridge_inner: line('#3a4149'),
    railway: line('#454c53'),
    railway_transit: line('#454c53'),
    railway_service: line('#3a4046'),
    railway_dashline: line('#181b1f'),
    railway_transit_dashline: line('#181b1f'),
    railway_service_dashline: line('#181b1f'),
    boundary_3: line('#474e55'),
    boundary_2: line('#5a6269'),
    boundary_disputed: line('#5a6269'),
    waterway_line_label: text('#6d8fae', '#14171a'),
    water_name_point_label: text('#6d8fae', '#14171a'),
    water_name_line_label: text('#6d8fae', '#14171a'),
    'highway-name-minor': text('#7f878f', '#14171a'),
    'highway-name-major': text('#7f878f', '#14171a'),
    airport: text('#8f979f', '#14171a'),
  },
}

/** Names of towns and countries (layers "label_…"). */
const PLACE_LABELS: Record<Theme, BaseColors[string]> = {
  light: text('#6f757b', '#ffffff'),
  dark: text('#9aa2aa', '#14171a'),
}

/** The colors Positron comes with, by layer and property: back to them where a theme has none of its own. */
const positronColors = new WeakMap<MapLibreMap, Map<string, unknown>>()

/** Colors the base map for the theme; call it once the style is there and again when the theme changes. */
export function applyBaseStyle(map: MapLibreMap, theme: Theme) {
  const originals = positronColors.get(map) ?? new Map<string, unknown>()
  const first = !positronColors.has(map)
  positronColors.set(map, originals)

  for (const id of new Set([...Object.keys(BASE_COLORS.light), ...Object.keys(BASE_COLORS.dark)])) {
    if (!map.getLayer(id)) continue
    const props = new Set([...Object.keys(BASE_COLORS.light[id] ?? {}), ...Object.keys(BASE_COLORS.dark[id] ?? {})]) as Set<ColorProp>
    for (const prop of props) {
      const key = `${id}|${prop}`
      if (!originals.has(key)) originals.set(key, map.getPaintProperty(id, prop))
      map.setPaintProperty(id, prop, (BASE_COLORS[theme][id]?.[prop] ?? originals.get(key)) as AllPaintProperties[ColorProp])
    }
  }

  for (const l of map.getStyle().layers ?? []) {
    if (l.type === 'symbol' && l.id.startsWith('label_')) {
      for (const [prop, color] of Object.entries(PLACE_LABELS[theme])) map.setPaintProperty(l.id, prop as ColorProp, color)
      if (first) map.setPaintProperty(l.id, 'text-halo-width', 1.5)
    } else if (first && ['highway-shield', 'road_shield', 'highway-name-path'].some((p) => l.id.startsWith(p))) {
      map.setLayoutProperty(l.id, 'visibility', 'none')
    }
  }
}

/** Takes over the colors of a layer the app added before, after a change of theme; everything else of it stays as it is now. */
export function recolorLayer(map: MapLibreMap, layer: AddLayerObject) {
  if (!map.getLayer(layer.id)) return
  const { paint, layout } = layer as { paint?: Record<string, unknown>; layout?: Record<string, unknown> }
  for (const [prop, value] of Object.entries(paint ?? {})) {
    if (prop.endsWith('-color')) map.setPaintProperty(layer.id, prop as ColorProp, value as string)
  }
  // a label with a second line has that one's color in its text
  const field = layout?.['text-field']
  if (Array.isArray(field) && field[0] === 'format') map.setLayoutProperty(layer.id, 'text-field', field as ['format'])
}
