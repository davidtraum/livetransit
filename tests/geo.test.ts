import { describe, expect, it } from 'vitest'
import { distance, hopSpeed, positionAt, prepareSegment, sliceShape } from '../shared/geo'
import { decodePolyline, encodePolyline, type LonLat } from '../shared/polyline'
import { currentBucket, dataZoomFor, lonLatToTile, tileBounds } from '../shared/tiles'

describe('polyline', () => {
  it('round-trips coordinates at several precisions', () => {
    const coords: LonLat[] = [
      [8.68201, 50.11092],
      [8.69012, 50.10731],
      [-122.41942, 37.77493],
      [179.9999, -45.5],
    ]
    for (const p of [3, 5, 6, 7]) {
      const back = decodePolyline(encodePolyline(coords, p), p)
      back.forEach(([lon, lat], i) => {
        expect(lon).toBeCloseTo(coords[i][0], p - 1)
        expect(lat).toBeCloseTo(coords[i][1], p - 1)
      })
    }
  })

  it('decodes the reference example from the format spec', () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5)).toEqual([
      [-120.2, 38.5],
      [-120.95, 40.7],
      [-126.453, 43.252],
    ])
  })
})

describe('positionAt', () => {
  // two hops east along a line of latitude, with a one minute stop in between
  const a: LonLat = [8.0, 50.0]
  const b: LonLat = [8.1, 50.0]
  const c: LonLat = [8.2, 50.0]
  const segs = [
    prepareSegment({ dep: 1000, arr: 1100, from: 'A', to: 'B', poly: encodePolyline([a, b]) }, 5),
    prepareSegment({ dep: 1160, arr: 1260, from: 'B', to: 'C', poly: encodePolyline([b, c]) }, 5),
  ]

  it('waits at the first stop before departure', () => {
    const p = positionAt(segs, 900)!
    expect(p.moving).toBe(false)
    expect(p.pos[0]).toBeCloseTo(8.0, 5)
  })

  it('interpolates while moving', () => {
    const p = positionAt(segs, 1050)!
    expect(p.moving).toBe(true)
    expect(p.pos[0]).toBeCloseTo(8.05, 4)
    expect(p.bearing).toBeCloseTo(90, 0)
  })

  it('dwells at intermediate stops', () => {
    const p = positionAt(segs, 1130)!
    expect(p.moving).toBe(false)
    expect(p.segment).toBe(1)
    expect(p.pos[0]).toBeCloseTo(8.1, 5)
  })

  it('lingers briefly at the end, then disappears', () => {
    expect(positionAt(segs, 1300)?.pos[0]).toBeCloseTo(8.2, 5)
    expect(positionAt(segs, 1400)).toBeNull()
  })

  it('reports the average speed of the hop while moving', () => {
    const p = positionAt(segs, 1050)!
    // 0.1° of longitude at 50° N is about 7.15 km, covered in 100 s
    expect(p.speed! * 3.6).toBeCloseTo(257, -1)
    expect(p.speed).toBeCloseTo(segs[0].length / 100, 6)
  })

  it('reports zero speed while standing', () => {
    expect(positionAt(segs, 900)!.speed).toBe(0)
    expect(positionAt(segs, 1130)!.speed).toBe(0)
    expect(positionAt(segs, 1300)!.speed).toBe(0)
  })

  it('gives no speed when the hop times are too coarse or implausible', () => {
    const instant = prepareSegment({ dep: 1000, arr: 1000, from: 'A', to: 'B', poly: encodePolyline([a, b]) }, 5)
    expect(hopSpeed(instant)).toBeNull()
    expect(positionAt([instant], 1000)!.speed).toBeNull()
    // 7 km in 40 s would be over 600 km/h
    const tooFast = prepareSegment({ dep: 1000, arr: 1040, from: 'A', to: 'B', poly: encodePolyline([a, b]) }, 5)
    expect(hopSpeed(tooFast)).toBeNull()
  })

  it('slices a shape by distance', () => {
    const s = segs[0]
    const half = sliceShape(s, s.length * 0.25, s.length * 0.75)
    expect(half[0][0]).toBeCloseTo(8.025, 4)
    expect(half[half.length - 1][0]).toBeCloseTo(8.075, 4)
    expect(distance(half[0], half[half.length - 1])).toBeCloseTo(s.length / 2, -1)
  })
})

describe('tiles', () => {
  it('maps map zoom to data zoom', () => {
    expect(dataZoomFor(4)).toBeNull()
    expect(dataZoomFor(5.5)).toBe(5)
    expect(dataZoomFor(8)).toBe(7)
    expect(dataZoomFor(14)).toBe(10)
  })

  it('finds the tile of a point and its bounds contain it', () => {
    const t = lonLatToTile(8.68, 50.11, 10)
    expect(t).toEqual({ x: 536, y: 346 })
    const b = tileBounds(10, t.x, t.y)
    expect(b.west).toBeLessThanOrEqual(8.68)
    expect(b.east).toBeGreaterThan(8.68)
    expect(b.south).toBeLessThanOrEqual(50.11)
    expect(b.north).toBeGreaterThan(50.11)
  })

  it('buckets time by the minute', () => {
    expect(currentBucket(1000)).toBe(960)
    expect(currentBucket(1019.9)).toBe(960)
    expect(currentBucket(1020)).toBe(1020)
  })
})

describe('splitLineName', () => {
  it('separates the train number from the line', async () => {
    const { splitLineName } = await import('../app/src/lib/theme')
    expect(splitLineName('RB34 (15734)')).toEqual({ line: 'RB34', number: '15734' })
    expect(splitLineName('ICE 593')).toEqual({ line: 'ICE 593', number: null })
    expect(splitLineName('S6')).toEqual({ line: 'S6', number: null })
  })
})
