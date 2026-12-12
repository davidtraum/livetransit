import type { ModeGroup } from '@shared/types'
import { MODE_STYLE, splitLineName } from './theme'

/**
 * Vehicle badges are drawn on demand into a canvas and handed to MapLibre as
 * images, so each line gets a crisp, chunky label in the app font.
 */
const PIXEL_RATIO = 2

export type PillSize = 'sm' | 'lg'

export function pillImageId(mode: ModeGroup, line: string, size: PillSize = 'sm'): string {
  return `pill|${size}|${mode}|${line}`
}

export function parsePillImageId(id: string): { size: PillSize; mode: ModeGroup; line: string } | null {
  if (!id.startsWith('pill|')) return null
  const [, size, mode, ...rest] = id.split('|')
  if (!(mode in MODE_STYLE)) return null
  return { size: size === 'lg' ? 'lg' : 'sm', mode: mode as ModeGroup, line: rest.join('|') }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, h / 2, w / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

export function drawPill(mode: ModeGroup, line: string, size: PillSize): { image: ImageData; pixelRatio: number } {
  const style = MODE_STYLE[mode]
  const k = (size === 'lg' ? 1.3 : 1) * PIXEL_RATIO
  const fontPx = 12.5 * k
  const bodyH = 20 * k
  const edge = 3 * k
  const border = 2 * PIXEL_RATIO
  const padX = 7 * k
  const radius = 8 * k

  const short = splitLineName(line).line
  const label = short.length > 10 ? `${short.slice(0, 9)}…` : short
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const font = `800 ${fontPx}px Nunito, ui-rounded, system-ui, sans-serif`
  ctx.font = font
  const textW = Math.ceil(ctx.measureText(label).width)
  const bodyW = Math.max(bodyH, textW + padX * 2)

  canvas.width = Math.ceil(bodyW + border * 2)
  canvas.height = Math.ceil(bodyH + edge + border * 2)
  ctx.font = font // resizing resets the context

  // white outline keeps badges readable on any background
  ctx.fillStyle = '#ffffff'
  roundRect(ctx, 0, 0, canvas.width, canvas.height, radius + border)
  ctx.fill()
  // darker bottom edge for the 3D look
  ctx.fillStyle = style.dark
  roundRect(ctx, border, border + edge, bodyW, bodyH, radius)
  ctx.fill()
  ctx.fillStyle = style.color
  roundRect(ctx, border, border, bodyW, bodyH, radius)
  ctx.fill()

  ctx.fillStyle = style.text
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, border + bodyW / 2, border + bodyH / 2 + 0.75 * PIXEL_RATIO)

  return { image: ctx.getImageData(0, 0, canvas.width, canvas.height), pixelRatio: PIXEL_RATIO }
}
