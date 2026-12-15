import { describe, expect, it } from 'vitest'
import { mapsNavLink } from '../app/src/lib/navigation'

const params = (url: string) => new URL(url).searchParams

describe('mapsNavLink', () => {
  it('routes on foot to the spot of the stop when its coordinates are known', () => {
    const url = mapsNavLink({ name: 'Köln Hbf', lat: 50.9430511, lon: 6.9589 })
    expect(url.startsWith('https://www.google.com/maps/dir/?')).toBe(true)
    expect(params(url).get('api')).toBe('1')
    expect(params(url).get('destination')).toBe('50.943051,6.958900')
    expect(params(url).get('travelmode')).toBe('walking')
  })

  it('falls back to the name of the station without coordinates', () => {
    const url = mapsNavLink({ name: 'Frankfurt (Main) Hbf & Süd' })
    expect(params(url).get('destination')).toBe('Frankfurt (Main) Hbf & Süd')
  })

  it('does not take a half-known spot', () => {
    expect(params(mapsNavLink({ name: 'Bonn Hbf', lat: 50.7, lon: null })).get('destination')).toBe('Bonn Hbf')
  })
})
