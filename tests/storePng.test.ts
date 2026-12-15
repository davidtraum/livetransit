import { crc32, deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript of the screenshot export
import { readPng, withoutAlpha, writeRgbPng } from '../scripts/screenshots/png.mjs'

/** Pixels with gradients, edges and noise, so every row filter gets used. */
function picture(width: number, height: number, channels: number): Buffer {
  const out = Buffer.alloc(width * height * channels)
  let seed = 7
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      const p = (y * width + x) * channels
      out[p] = (x * 9) & 0xff
      out[p + 1] = y % 7 < 3 ? 255 : (y * 13) & 0xff
      out[p + 2] = seed & 0xff
      if (channels === 4) out[p + 3] = x === 3 ? 234 : 255
    }
  }
  return out
}

function chunk(type: string, body: Buffer): Buffer {
  const out = Buffer.alloc(12 + body.length)
  out.writeUInt32BE(body.length, 0)
  out.write(type, 4, 'latin1')
  body.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length)
  return out
}

/** An RGBA PNG the simple way: every row unfiltered. */
function rgbaPng(width: number, height: number, rgba: Buffer): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 6, 0, 0, 0], 8)
  const stride = width * 4
  const rows = Buffer.concat(Array.from({ length: height }, (_, y) => [Buffer.from([0]), rgba.subarray(y * stride, (y + 1) * stride)]).flat())
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

describe('store screenshot PNGs', () => {
  it('reads back what it writes, whatever filter each row got', () => {
    const rgb = picture(37, 23, 3)
    const png = readPng(writeRgbPng(37, 23, rgb))
    expect(png).toMatchObject({ width: 37, height: 23, color: 2 })
    expect(png.pixels.equals(rgb)).toBe(true)
  })

  it('drops the alpha channel and keeps the colors', () => {
    const rgba = picture(16, 9, 4)
    const out = readPng(withoutAlpha(rgbaPng(16, 9, rgba)))
    expect(out.color).toBe(2)
    const expected = Buffer.alloc(16 * 9 * 3)
    for (let p = 0, q = 0; p < rgba.length; p += 4, q += 3) rgba.copy(expected, q, p, p + 3)
    expect(out.pixels.equals(expected)).toBe(true)
  })

  it('leaves an RGB picture as it is', () => {
    const png = writeRgbPng(4, 4, picture(4, 4, 3))
    expect(withoutAlpha(png)).toBe(png)
  })
})
