import type { Theme } from '@/composables/useTheme'
import { cellCenter, type HeatCell } from '@shared/stats'

/*
 * The heat map of the delays: a picture of Germany where every district has the
 * color of its average delay, flowing over into those around it. It covers the
 * cells the worker counts in. The colors are shared out among the districts: the
 * strongest is for the latest one, whatever its delay is.
 */

/**
 * The share of the districts that is less late than each of the colors. Going by that alone, everything late would be
 * about as red as the latest; by even steps of minutes, one very late district would leave all others pale. The scale
 * is half way between.
 */
const HEAT_SHARES = [0, 0.25, 0.5, 0.75, 0.9, 1] as const

/** What the map shows. */
export interface Heat {
  cells: readonly HeatCell[]
  /** district → how late it is, in seconds */
  delays: ReadonlyMap<string, number>
  /** the delays (seconds) the colors stand for: from the most punctual to the latest district */
  stops: readonly number[]
}

export function heatOf(cells: readonly HeatCell[], delays: ReadonlyMap<string, number>): Heat {
  const sorted = [...delays.values()].sort((a, b) => a - b)
  const last = sorted.length - 1
  const stops = HEAT_SHARES.map((share, i) => {
    const at = share * last
    const from = Math.floor(at)
    const byShare = sorted[from] + ((sorted[from + 1] ?? sorted[from]) - sorted[from]) * (at - from)
    const byMinutes = sorted[0] + ((sorted[last] - sorted[0]) * i) / (HEAT_SHARES.length - 1)
    // not a hair past the latest one
    return Math.min(sorted[last], Math.sqrt(byShare * byMinutes))
  })
  return { cells: cells.filter(([, district]) => delays.has(district)), delays, stops: sorted.length ? stops : [] }
}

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

/** Where a delay (seconds) is on the scale: 0 = first color, 1 = last. */
export function heatPosition(delay: number, stops: readonly number[]): number {
  const last = stops.length - 1
  // where no one is late nothing is red
  if (delay >= stops[last] && stops[last] > 0) return 1
  if (delay <= stops[0]) return 0
  for (let i = 0; i < last; i++) {
    if (delay < stops[i + 1]) return (i + (delay - stops[i]) / (stops[i + 1] - stops[i])) / last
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

/** How far the delays of neighbours flow into each other, in km: wide enough for soft transitions, narrow enough that every district is still there. */
const BLUR_KM = 12
/** How far the color goes around a cell before it has faded out: less, or it would run far over the borders. */
const FADE_KM = 58
/** pixels per km at the middle of Germany */
const PX_PER_KM = HEAT_WIDTH / ((HEAT_BOUNDS.east - HEAT_BOUNDS.west) * 111.32 * Math.cos(51.2 * RAD))

/** 1 in the middle, ending smoothly at the reach. */
function bell(distance: number, reach: number): number {
  const rest = 1 - (distance / reach) ** 2
  return rest > 0 ? rest ** 4 : 0
}

/** How much a cell counts at a distance (pixels); never nothing, so far out it is the color of the nearest one. */
const flow = (distance: number) => Math.exp(-0.5 * (distance / (BLUR_KM * PX_PER_KM)) ** 2)

/** A row of cells, already smoothed from west to east: one value per pixel. */
interface Row {
  y: number
  sum: Float32Array
  weight: Float32Array
  near: Float32Array
}

/** A cell in the picture. */
interface Spot {
  x: number
  y: number
  district: string
}

const spotOf = ([cell, district]: HeatCell): Spot => {
  const { lat, lon } = cellCenter(cell)
  return {
    x: ((lon - HEAT_BOUNDS.west) / (HEAT_BOUNDS.east - HEAT_BOUNDS.west)) * HEAT_WIDTH - 0.5,
    y: ((TOP - mercator(lat)) / HEIGHT_MERC) * HEAT_HEIGHT - 0.5,
    district,
  }
}

/** How often the smoothing is made up for: enough for a district of a single cell. */
const CORRECTIONS = 24
/** How far towards the ends of the scale that may take a district that is not the latest. */
const LEEWAY = 0.25

/**
 * What to smooth so that every district ends up with about its own delay: smoothing alone would even out just the
 * latest and the most punctual ones. What a district is off by is put on top, again and again; only the latest one may
 * go past the end of the scale for that. The others only get a little stronger: at the edge of the map nothing evens
 * them out again, and no other place may look as late.
 */
function sharpened(spots: readonly Spot[], delays: ReadonlyMap<string, number>): Map<string, number> {
  const reach = FADE_KM * PX_PER_KM
  // district → how much each district counts in it, over all of its cells
  const shares = new Map<string, Map<string, number>>()
  const cellsIn = new Map<string, number>()
  const sorted = [...spots].sort((a, b) => a.x - b.x)
  let first = 0
  for (const at of sorted) {
    while (sorted[first].x < at.x - reach) first++
    const near = new Map<string, number>()
    let all = 0
    for (let i = first; i < sorted.length && sorted[i].x < at.x + reach; i++) {
      const { x, y, district } = sorted[i]
      if (Math.abs(y - at.y) >= reach) continue
      const k = flow(x - at.x) * flow(y - at.y)
      all += k
      near.set(district, (near.get(district) ?? 0) + k)
    }
    let sum = shares.get(at.district)
    if (!sum) shares.set(at.district, (sum = new Map()))
    for (const [district, k] of near) sum.set(district, (sum.get(district) ?? 0) + k / all)
    cellsIn.set(at.district, (cellsIn.get(at.district) ?? 0) + 1)
  }
  const lowest = Math.min(...delays.values())
  const latest = Math.max(...delays.values())
  let input = delays
  for (let i = 0; i < CORRECTIONS; i++) {
    const next = new Map<string, number>()
    for (const [district, sum] of shares) {
      const wanted = delays.get(district)!
      let shown = 0
      for (const [other, k] of sum) shown += k * input.get(other)!
      const value = Math.max(wanted + (lowest - wanted) * LEEWAY, input.get(district)! + wanted - shown / cellsIn.get(district)!)
      next.set(district, wanted === latest ? value : Math.min(wanted + (latest - wanted) * LEEWAY, value))
    }
    input = next
  }
  return new Map(input)
}

/** The picture as RGBA, HEAT_WIDTH × HEAT_HEIGHT; transparent where nothing was measured. */
export function heatPixels({ cells, delays, stops }: Heat, theme: Theme): Uint8ClampedArray<ArrayBuffer> {
  const w = HEAT_WIDTH
  const h = HEAT_HEIGHT
  const fade = FADE_KM * PX_PER_KM
  const spots = cells.map(spotOf)
  const values = sharpened(spots, delays)
  // west to east first, then north to south: thousands of cells take hardly longer than a few
  const rows = new Map<number, Row>()
  for (const { x, y, district } of spots) {
    const avg = values.get(district)!
    let row = rows.get(y)
    if (!row) rows.set(y, (row = { y, sum: new Float32Array(w), weight: new Float32Array(w), near: new Float32Array(w) }))
    for (let px = Math.max(0, Math.ceil(x - fade)); px <= Math.min(w - 1, x + fade); px++) {
      const k = flow(px - x)
      row.sum[px] += k * avg
      row.weight[px] += k
      row.near[px] += bell(px - x, fade)
    }
  }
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
      const f = bell(py - row.y, fade)
      if (!f) continue
      const k = flow(py - row.y)
      for (let px = 0; px < w; px++) {
        sum[px] += k * row.sum[px]
        weight[px] += k * row.weight[px]
        near[px] += f * row.near[px]
      }
    }
    for (let px = 0; px < w; px++) {
      if (!near[px]) continue
      const step = Math.round(heatPosition(sum[px] / weight[px], stops) * (STEPS - 1)) * 3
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
  next(heat: Heat, theme: Theme): void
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
    next(heat, theme) {
      draw(before, shown, 'copy', 1)
      after.putImageData(new ImageData(heatPixels(heat, theme), HEAT_WIDTH, HEAT_HEIGHT), 0, 0)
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
