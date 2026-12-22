import type { Theme } from '@/composables/useTheme'
import { cellCenter, type HeatCell } from '@shared/stats'

/*
 * The heat map of the delays: a picture of Germany where every pixel has the
 * average delay around it, smoothed between the cells the worker counts in.
 */

/** Average delays (minutes) the colors stand for, evenly spaced on the scale. */
export const HEAT_STOPS = [0, 1, 2, 4, 8, 15] as const

/** From faint to strong, later is always redder: dark on the light map, glowing on the dark one. */
export const HEAT_COLORS: Record<Theme, readonly string[]> = {
  light: ['#f6d9bf', '#eeb78c', '#e1905c', '#cb6638', '#a8442a', '#6b1d18'],
  dark: ['#34251f', '#572e1f', '#7c341f', '#a23822', '#ca382a', '#f33537'],
}

/** At least 6, 15, 30 and 60 min late, side by side on a card: the same reds, but none so faint that it is lost there. */
export const LATE_COLORS: Record<Theme, readonly string[]> = {
  light: HEAT_COLORS.light.slice(1, 5),
  dark: ['#fcc89f', '#faa36c', '#f97849', '#f33537'],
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

/** How far a cell colors its surroundings, in km: far enough that neighbours flow into each other instead of standing as dots. */
const REACH_KM = 75
/** How far the color itself goes before it has faded out: less, or it would run far over the borders. */
const FADE_KM = 58
/** pixels per km at the middle of Germany */
const PX_PER_KM = HEAT_WIDTH / ((HEAT_BOUNDS.east - HEAT_BOUNDS.west) * 111.32 * Math.cos(51.2 * RAD))
/** Weight of the average of all of Germany: a single late train somewhere does not stand out like a whole city. */
const PRIOR = 1

/** 1 in the middle, ending smoothly at the reach. */
function bell(distance: number, reach: number): number {
  const rest = 1 - (distance / reach) ** 2
  return rest > 0 ? rest ** 4 : 0
}

/** A row of cells, already smoothed from west to east: one value per pixel. */
interface Row {
  y: number
  sum: Float32Array
  weight: Float32Array
  near: Float32Array
}

/** The picture as RGBA, HEAT_WIDTH × HEAT_HEIGHT; transparent where nothing was measured. */
export function heatPixels(cells: readonly HeatCell[], theme: Theme): Uint8ClampedArray<ArrayBuffer> {
  const w = HEAT_WIDTH
  const h = HEAT_HEIGHT
  const reach = REACH_KM * PX_PER_KM
  const fade = FADE_KM * PX_PER_KM
  let measured = 0
  let late = 0
  // west to east first, then north to south: thousands of cells take hardly longer than a few
  const rows = new Map<number, Row>()
  for (const [cell, , count, avg] of cells) {
    measured += count
    late += count * avg
    const { lat, lon } = cellCenter(cell)
    let row = rows.get(lat)
    if (!row) {
      const y = ((TOP - mercator(lat)) / HEIGHT_MERC) * h - 0.5
      rows.set(lat, (row = { y, sum: new Float32Array(w), weight: new Float32Array(w), near: new Float32Array(w) }))
    }
    const x = ((lon - HEAT_BOUNDS.west) / (HEAT_BOUNDS.east - HEAT_BOUNDS.west)) * w - 0.5
    // a big city counts more than the village next to it, but does not drown it
    const trust = Math.sqrt(count)
    for (let px = Math.max(0, Math.ceil(x - reach)); px <= Math.min(w - 1, x + reach); px++) {
      const k = bell(px - x, reach) * trust
      row.sum[px] += k * avg
      row.weight[px] += k
      row.near[px] += bell(px - x, fade)
    }
  }
  const average = measured ? late / measured : 0
  const colors = ramp(theme)
  const out = new Uint8ClampedArray(w * h * 4)
  const sum = new Float32Array(w)
  const weight = new Float32Array(w)
  const near = new Float32Array(w)
  for (let py = 0; py < h; py++) {
    sum.fill(0)
    weight.fill(0)
    near.fill(0)
    for (const row of rows.values()) {
      const k = bell(py - row.y, reach)
      if (!k) continue
      const f = bell(py - row.y, fade)
      for (let px = 0; px < w; px++) {
        sum[px] += k * row.sum[px]
        weight[px] += k * row.weight[px]
        near[px] += f * row.near[px]
      }
    }
    for (let px = 0; px < w; px++) {
      if (!near[px]) continue
      const step = Math.round(heatPosition((sum[px] + PRIOR * average) / (weight[px] + PRIOR) / 60) * (STEPS - 1)) * 3
      const i = (py * w + px) * 4
      out[i] = colors[step]
      out[i + 1] = colors[step + 1]
      out[i + 2] = colors[step + 2]
      // eases in and out, so the colors end without an edge
      const cover = Math.min(1, near[px])
      out[i + 3] = cover * cover * (3 - 2 * cover) * 255
    }
  }
  return out
}

/** The picture on a canvas for the map, going over from one to the next; null without a canvas. */
export interface HeatCanvas {
  canvas: HTMLCanvasElement
  /** Sets the picture to go to, from whatever is shown right now. */
  next(cells: readonly HeatCell[], theme: Theme): void
  /** Shows the way there: 0 = still the picture from before, 1 = the next one. */
  blend(progress: number): void
}

export function heatCanvas(): HeatCanvas | null {
  const [shown, before, after] = [0, 1, 2].map(() => {
    const canvas = document.createElement('canvas')
    canvas.width = HEAT_WIDTH
    canvas.height = HEAT_HEIGHT
    return canvas.getContext('2d')
  })
  if (!shown || !before || !after) return null

  /** Draws one picture in place of what is there, or adds it to that. */
  function draw(to: CanvasRenderingContext2D, from: CanvasRenderingContext2D, how: 'copy' | 'lighter', alpha: number) {
    to.globalCompositeOperation = how
    to.globalAlpha = alpha
    to.drawImage(from.canvas, 0, 0)
  }

  return {
    canvas: shown.canvas,
    next(cells, theme) {
      draw(before, shown, 'copy', 1)
      after.putImageData(new ImageData(heatPixels(cells, theme), HEAT_WIDTH, HEAT_HEIGHT), 0, 0)
    },
    blend(progress) {
      // both shares add up to 1: places that keep their color do not flicker in between
      draw(shown, before, 'copy', 1 - progress)
      draw(shown, after, 'lighter', progress)
    },
  }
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
