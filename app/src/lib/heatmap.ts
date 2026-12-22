import type { Theme } from '@/composables/useTheme'
import { cellCenter, type HeatCell } from '@shared/stats'

/*
 * The heat map of the delays: a picture of Germany where every pixel has the
 * average delay around it, smoothed between the cells the worker counts in.
 */

/** Average delays (minutes) the colors stand for, evenly spaced on the scale. */
export const HEAT_STOPS = [0, 1, 2, 4, 8, 15] as const

/** One hue from faint to strong: dark on the light map, bright on the dark one. */
export const HEAT_COLORS: Record<Theme, readonly string[]> = {
  light: ['#f6d9bf', '#eeb78c', '#e1905c', '#cb6638', '#a8442a', '#6b1d18'],
  dark: ['#3a2620', '#6b3524', '#9c4b2e', '#cf7145', '#f0a67d', '#ffdcc6'],
}

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]

/** Where a delay is on the scale: 0 = first color, 1 = last. */
export function heatPosition(minutes: number): number {
  const last = HEAT_STOPS.length - 1
  for (let i = 0; i < last; i++) {
    if (minutes < HEAT_STOPS[i + 1]) return Math.max(0, i + (minutes - HEAT_STOPS[i]) / (HEAT_STOPS[i + 1] - HEAT_STOPS[i])) / last
  }
  return 1
}

const STEPS = 256
/** The scale in fine steps, [r, g, b, r, g, b, …]. */
function ramp(theme: Theme): Uint8Array {
  const colors = HEAT_COLORS[theme].map(rgb)
  const out = new Uint8Array(STEPS * 3)
  for (let i = 0; i < STEPS; i++) {
    const at = (i / (STEPS - 1)) * (colors.length - 1)
    const from = Math.min(colors.length - 2, Math.floor(at))
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(colors[from][c] + (colors[from + 1][c] - colors[from][c]) * (at - from))
  }
  return out
}

/** Black or white, whichever reads better on a color. */
export function inkOn(hex: string): string {
  const [r, g, b] = rgb(hex).map((v) => (v / 255) ** 2.2)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#16181a' : '#ffffff'
}

/** What the picture covers: Germany with some room for the colors to fade out. */
export const HEAT_BOUNDS = { west: 5.4, south: 47, east: 15.5, north: 55.3 } as const

const RAD = Math.PI / 180
const mercator = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2))

const TOP = mercator(HEAT_BOUNDS.north)
const HEIGHT_MERC = TOP - mercator(HEAT_BOUNDS.south)
const WIDTH_MERC = (HEAT_BOUNDS.east - HEAT_BOUNDS.west) * RAD
export const HEAT_WIDTH = 420
export const HEAT_HEIGHT = Math.round((HEAT_WIDTH * HEIGHT_MERC) / WIDTH_MERC)

/** How far a cell reaches, in km: neighbours melt together, a town 40 km away keeps its own color. */
const REACH_KM = 38
/** pixels per km at the middle of Germany */
const PX_PER_KM = HEAT_WIDTH / ((HEAT_BOUNDS.east - HEAT_BOUNDS.west) * 111.32 * Math.cos(51.2 * RAD))
/** This much of a cell's weight (at its center it is 1) is fully covered; less fades out. */
const FULL_AT = 0.6
/** Weight of the average of all of Germany: takes over where the nearest cells are far, so no edges show between them. */
const PRIOR = 0.25

/** The picture as RGBA, HEAT_WIDTH × HEAT_HEIGHT; transparent where nothing was measured. */
export function heatPixels(cells: readonly HeatCell[], theme: Theme): Uint8ClampedArray<ArrayBuffer> {
  const w = HEAT_WIDTH
  const h = HEAT_HEIGHT
  const sum = new Float32Array(w * h)
  const weight = new Float32Array(w * h)
  const near = new Float32Array(w * h)
  const reach = REACH_KM * PX_PER_KM
  let measured = 0
  let late = 0
  for (const [, , count, avg] of cells) {
    measured += count
    late += count * avg
  }
  const average = measured ? late / measured : 0
  for (const [cell, , count, avg] of cells) {
    const { lat, lon } = cellCenter(cell)
    const x = ((lon - HEAT_BOUNDS.west) / (HEAT_BOUNDS.east - HEAT_BOUNDS.west)) * w - 0.5
    const y = ((TOP - mercator(lat)) / HEIGHT_MERC) * h - 0.5
    // a big city counts more than the village next to it, but does not drown it
    const trust = Math.sqrt(count)
    for (let py = Math.max(0, Math.ceil(y - reach)); py <= Math.min(h - 1, y + reach); py++) {
      for (let px = Math.max(0, Math.ceil(x - reach)); px <= Math.min(w - 1, x + reach); px++) {
        // a bell that ends smoothly at the reach
        const rest = 1 - ((px - x) ** 2 + (py - y) ** 2) / (reach * reach)
        if (rest <= 0) continue
        const k = rest ** 4
        const i = py * w + px
        sum[i] += k * trust * avg
        weight[i] += k * trust
        near[i] += k
      }
    }
  }
  const colors = ramp(theme)
  const out = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    if (!weight[i]) continue
    const step = Math.round(heatPosition((sum[i] + PRIOR * average) / (weight[i] + PRIOR) / 60) * (STEPS - 1)) * 3
    out[i * 4] = colors[step]
    out[i * 4 + 1] = colors[step + 1]
    out[i * 4 + 2] = colors[step + 2]
    out[i * 4 + 3] = Math.min(1, near[i] / FULL_AT) * 255
  }
  return out
}

/** The picture for the map, as a data URL; null without a canvas. */
export function heatImage(cells: readonly HeatCell[], theme: Theme): string | null {
  const canvas = document.createElement('canvas')
  canvas.width = HEAT_WIDTH
  canvas.height = HEAT_HEIGHT
  const context = canvas.getContext('2d')
  if (!context) return null
  context.putImageData(new ImageData(heatPixels(cells, theme), HEAT_WIDTH, HEAT_HEIGHT), 0, 0)
  return canvas.toDataURL()
}

/** The middle of some cells, where most was measured; null without any. */
export function heatCenter(cells: readonly HeatCell[]): { lat: number; lon: number } | null {
  let n = 0
  let lat = 0
  let lon = 0
  for (const [cell, , count] of cells) {
    const c = cellCenter(cell)
    n += count
    lat += c.lat * count
    lon += c.lon * count
  }
  return n ? { lat: lat / n, lon: lon / n } : null
}

/** Everything some cells cover, with their edges. */
export function heatExtent(cells: readonly HeatCell[]): [west: number, south: number, east: number, north: number] | null {
  if (!cells.length) return null
  const all = cells.map(([cell]) => cellCenter(cell))
  const lats = all.map((c) => c.lat)
  const lons = all.map((c) => c.lon)
  return [Math.min(...lons) - 0.1, Math.min(...lats) - 0.06, Math.max(...lons) + 0.1, Math.max(...lats) + 0.06]
}
