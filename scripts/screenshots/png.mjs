import { crc32, deflateSync, inflateSync } from 'node:zlib'

/*
 * Just enough PNG for the store screenshots: App Store Connect and Google Play
 * want images without an alpha channel, Chromium sometimes saves one (a seam
 * of slightly see-through pixels where a scaled frame meets the page).
 */

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const RGB = 2
const RGBA = 6

function paeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** The value filter `type` predicts for byte `i` of a row (`bpp` bytes per pixel). */
function predict(type, row, prev, i, bpp) {
  const a = i >= bpp ? row[i - bpp] : 0
  const b = prev[i]
  const c = i >= bpp ? prev[i - bpp] : 0
  switch (type) {
    case 1:
      return a
    case 2:
      return b
    case 3:
      return (a + b) >> 1
    case 4:
      return paeth(a, b, c)
    default:
      return 0
  }
}

/** Width, height, color type and the unfiltered pixels of an 8-bit, non-interlaced RGB or RGBA PNG. */
export function readPng(png) {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG')
  let header = null
  const data = []
  const extra = []
  for (let pos = 8; pos < png.length; ) {
    const length = png.readUInt32BE(pos)
    const type = png.toString('latin1', pos + 4, pos + 8)
    const body = png.subarray(pos + 8, pos + 8 + length)
    if (type === 'IHDR') header = body
    else if (type === 'IDAT') data.push(body)
    else if (type !== 'IEND' && !data.length) extra.push(png.subarray(pos, pos + 12 + length))
    pos += 12 + length
  }
  if (!header) throw new Error('PNG without header')
  const width = header.readUInt32BE(0)
  const height = header.readUInt32BE(4)
  const [depth, color, , , interlace] = header.subarray(8, 13)
  if (depth !== 8 || (color !== RGB && color !== RGBA) || interlace !== 0) {
    throw new Error(`unsupported PNG: depth ${depth}, color type ${color}, interlace ${interlace}`)
  }
  const bpp = color === RGBA ? 4 : 3
  const stride = width * bpp
  const raw = inflateSync(Buffer.concat(data))
  const pixels = Buffer.alloc(height * stride)
  let prev = Buffer.alloc(stride)
  for (let y = 0; y < height; y++) {
    const type = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const row = pixels.subarray(y * stride, (y + 1) * stride)
    for (let i = 0; i < stride; i++) row[i] = (line[i] + predict(type, row, prev, i, bpp)) & 0xff
    prev = row
  }
  return { width, height, color, pixels, extra }
}

function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length)
  out.writeUInt32BE(body.length, 0)
  out.write(type, 4, 'latin1')
  body.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length)
  return out
}

/** A 24-bit PNG of `rgb` (3 bytes per pixel); each row gets the filter that compresses best. */
export function writeRgbPng(width, height, rgb, extra = []) {
  const stride = width * 3
  const filtered = Buffer.alloc(height * (stride + 1))
  const candidate = Buffer.alloc(stride)
  let prev = Buffer.alloc(stride)
  for (let y = 0; y < height; y++) {
    const row = rgb.subarray(y * stride, (y + 1) * stride)
    const target = filtered.subarray(y * (stride + 1), (y + 1) * (stride + 1))
    let best = Infinity
    for (let type = 0; type <= 4; type++) {
      let cost = 0
      for (let i = 0; i < stride; i++) {
        const v = (row[i] - predict(type, row, prev, i, 3)) & 0xff
        candidate[i] = v
        cost += v < 128 ? v : 256 - v
      }
      if (cost < best) {
        best = cost
        target[0] = type
        candidate.copy(target, 1)
      }
    }
    prev = row
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, RGB, 0, 0, 0], 8)
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    ...extra,
    chunk('IDAT', deflateSync(filtered, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** The PNG as 24-bit RGB: the alpha channel is dropped (the screenshots are opaque but for a seam). */
export function withoutAlpha(png) {
  const { width, height, color, pixels, extra } = readPng(png)
  if (color === RGB) return png
  const rgb = Buffer.alloc(width * height * 3)
  for (let p = 0, q = 0; p < pixels.length; p += 4, q += 3) {
    rgb[q] = pixels[p]
    rgb[q + 1] = pixels[p + 1]
    rgb[q + 2] = pixels[p + 2]
  }
  return writeRgbPng(width, height, rgb, extra)
}
