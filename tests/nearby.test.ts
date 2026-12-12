import { describe, expect, it } from 'vitest'
import { distance } from '../shared/geo'
import { nearestStops } from '../shared/nearby'
import { lonLatToTile, STOP_TILE_ZOOM, tileBounds, tilesAround } from '../shared/tiles'
import type { StopMarker } from '../shared/types'

const z = STOP_TILE_ZOOM

describe('tilesAround', () => {
  it('needs only its own tile for a point in the middle of it', () => {
    const own = lonLatToTile(8.68, 50.11, z)
    const b = tileBounds(z, own.x, own.y)
    const lon = (b.west + b.east) / 2
    const lat = (b.north + b.south) / 2
    expect(tilesAround(lon, lat, 500, z)).toEqual([own])
  })

  it('adds the neighbours a radius reaches into, own tile first', () => {
    const own = lonLatToTile(8.68, 50.11, z)
    const b = tileBounds(z, own.x, own.y)
    // just inside the north-west corner: the circle spills into three neighbours
    const tiles = tilesAround(b.west + 0.001, b.north - 0.001, 1000, z)
    expect(tiles[0]).toEqual(own)
    expect(tiles).toHaveLength(4)
    expect(tiles).toEqual(
      expect.arrayContaining([
        { x: own.x - 1, y: own.y - 1 },
        { x: own.x, y: own.y - 1 },
        { x: own.x - 1, y: own.y },
      ]),
    )
  })

  it('covers the whole radius', () => {
    const lon = 13.405
    const lat = 52.52
    const tiles = tilesAround(lon, lat, 2000, z)
    // points 2 km away in every direction lie in one of the tiles
    for (const [dLon, dLat] of [
      [0.0295, 0],
      [-0.0295, 0],
      [0, 0.018],
      [0, -0.018],
    ]) {
      const p = lonLatToTile(lon + dLon, lat + dLat, z)
      expect(tiles).toContainEqual(p)
    }
  })
})

describe('nearestStops', () => {
  const here = { lat: 50.11, lon: 8.68 }
  const stop = (id: string, dLon: number, importance = 1): StopMarker => ({
    id,
    name: id,
    lat: here.lat,
    lon: here.lon + dLon,
    modes: ['bus'],
    importance,
  })

  it('sorts by distance and keeps the true distance', () => {
    const list = nearestStops([stop('far', 0.01), stop('near', 0.002), stop('mid', 0.005)], here, 2000, 10)
    expect(list.map((n) => n.stop.id)).toEqual(['near', 'mid', 'far'])
    expect(list[0].distance).toBeCloseTo(distance([here.lon, here.lat], [here.lon + 0.002, here.lat]), 5)
  })

  it('leaves out stations beyond the radius and past the limit', () => {
    const stops = [stop('a', 0.001), stop('b', 0.002), stop('c', 0.003), stop('out', 0.05)]
    expect(nearestStops(stops, here, 2000, 2).map((n) => n.stop.id)).toEqual(['a', 'b'])
    expect(nearestStops(stops, here, 2000, 10).map((n) => n.stop.id)).not.toContain('out')
  })

  it('counts a station from two tiles once', () => {
    expect(nearestStops([stop('a', 0.001), stop('a', 0.001)], here, 2000, 10)).toHaveLength(1)
  })

  it('puts the busier one first at the same distance', () => {
    const list = nearestStops([stop('quiet', 0.002, 1), stop('busy', 0.002, 5)], here, 2000, 10)
    expect(list.map((n) => n.stop.id)).toEqual(['busy', 'quiet'])
  })
})
