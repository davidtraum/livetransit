import { describe, expect, it } from 'vitest'
import { distance } from '../shared/geo'
import { nearbyBounds, nearestStops, stationsFirst } from '../shared/nearby'
import { lonLatToTile, STOP_TILE_ZOOM, tileBounds, tilesAround } from '../shared/tiles'
import type { ModeGroup, StopMarker } from '../shared/types'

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

describe('stationsFirst', () => {
  const at = (id: string, distance: number, modes: ModeGroup[]) => ({
    stop: { id, name: id, lat: 50.11, lon: 8.68, modes, importance: 1 } satisfies StopMarker,
    distance,
  })

  it('lists stations before bus and tram stops, each nearest first', () => {
    const list = stationsFirst([
      at('bus', 100, ['bus']),
      at('tram', 200, ['tram', 'bus']),
      at('s-bahn', 300, ['suburban', 'bus']),
      at('u-bahn', 400, ['subway']),
      at('none', 500, []),
      at('hbf', 900, ['longdistance', 'regional']),
    ])
    expect(list.map((n) => n.stop.id)).toEqual(['s-bahn', 'u-bahn', 'hbf', 'bus', 'tram', 'none'])
  })

  it('leaves the list it was given alone', () => {
    const list = [at('bus', 100, ['bus']), at('hbf', 900, ['regional'])]
    stationsFirst(list)
    expect(list.map((n) => n.stop.id)).toEqual(['bus', 'hbf'])
  })
})

describe('nearbyBounds', () => {
  const here = { lat: 50.11, lon: 8.68 }
  const near = (id: string, lat: number, lon: number) => ({
    stop: { id, name: id, lat, lon, modes: ['bus'], importance: 1 } satisfies StopMarker,
    distance: 0,
  })

  it('takes in the point and every station', () => {
    const stops = [near('n', 50.12, 8.681), near('sw', 50.105, 8.67), near('e', 50.111, 8.69)]
    expect(nearbyBounds(here, stops)).toEqual([
      [8.67, 50.105],
      [8.69, 50.12],
    ])
  })

  it('keeps the point inside when all stations lie to one side', () => {
    expect(nearbyBounds(here, [near('ne', 50.12, 8.69)])).toEqual([
      [8.68, 50.11],
      [8.69, 50.12],
    ])
  })

  it('is just the point without stations', () => {
    expect(nearbyBounds(here, [])).toEqual([
      [8.68, 50.11],
      [8.68, 50.11],
    ])
  })
})
