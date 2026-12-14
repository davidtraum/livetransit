import { describe, expect, it } from 'vitest'
import { orderPlaces } from '../shared/places'
import type { ModeGroup, PlaceMatch } from '../shared/types'

const place = (id: string, type: PlaceMatch['type'], modes: ModeGroup[] = []): PlaceMatch => ({
  id,
  name: id,
  type,
  lat: 50.11,
  lon: 8.68,
  area: null,
  modes,
})

describe('orderPlaces', () => {
  it('lists stations, then bus and tram stops, then addresses and places', () => {
    const out = orderPlaces([
      place('street', 'ADDRESS'),
      place('bus', 'STOP', ['bus']),
      place('town', 'PLACE'),
      place('hbf', 'STOP', ['longdistance', 'regional', 'bus']),
      place('tram', 'STOP', ['tram']),
      place('u-bahn', 'STOP', ['subway', 'bus']),
    ])
    expect(out.map((p) => p.id)).toEqual(['hbf', 'u-bahn', 'bus', 'tram', 'street', 'town'])
  })

  it('keeps the given order (relevance, distance) within each group', () => {
    const out = orderPlaces([
      place('town-a', 'PLACE'),
      place('stop-a', 'STOP', ['bus']),
      place('station-a', 'STOP', ['suburban']),
      place('town-b', 'PLACE'),
      place('station-b', 'STOP', ['regional']),
      place('stop-b', 'STOP', []),
    ])
    expect(out.map((p) => p.id)).toEqual(['station-a', 'station-b', 'stop-a', 'stop-b', 'town-a', 'town-b'])
  })

  it('leaves the list it was given alone', () => {
    const list = [place('town', 'PLACE'), place('hbf', 'STOP', ['regional'])]
    orderPlaces(list)
    expect(list.map((p) => p.id)).toEqual(['town', 'hbf'])
  })
})
