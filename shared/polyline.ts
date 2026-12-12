/**
 * Google encoded polyline codec. Uses arithmetic instead of bit operations so
 * precision 6/7 values cannot overflow 32-bit integers.
 * Coordinates are [lon, lat] (GeoJSON order).
 */
export type LonLat = [number, number]

export function decodePolyline(str: string, precision = 5): LonLat[] {
  const factor = 10 ** precision
  const out: LonLat[] = []
  let i = 0
  let lat = 0
  let lon = 0
  while (i < str.length) {
    lat += readValue()
    lon += readValue()
    out.push([lon / factor, lat / factor])
  }
  return out

  function readValue(): number {
    let result = 0
    let shift = 0
    let b: number
    do {
      b = str.charCodeAt(i++) - 63
      result += (b & 0x1f) * 2 ** shift
      shift += 5
      // charCodeAt past the end yields NaN, which also ends the loop
    } while (b >= 0x20)
    return result % 2 ? -(result + 1) / 2 : result / 2
  }
}

export function encodePolyline(coords: LonLat[], precision = 5): string {
  const factor = 10 ** precision
  let out = ''
  let prevLat = 0
  let prevLon = 0
  for (const [lonF, latF] of coords) {
    const lat = Math.round(latF * factor)
    const lon = Math.round(lonF * factor)
    out += encodeValue(lat - prevLat) + encodeValue(lon - prevLon)
    prevLat = lat
    prevLon = lon
  }
  return out
}

function encodeValue(v: number): string {
  let x = v < 0 ? -2 * v - 1 : 2 * v
  let s = ''
  while (x >= 0x20) {
    s += String.fromCharCode((x % 0x20) + 0x20 + 63)
    x = Math.floor(x / 0x20)
  }
  return s + String.fromCharCode(x + 63)
}
