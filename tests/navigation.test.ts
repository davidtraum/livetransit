import { describe, expect, it } from 'vitest'
import { mapsNavLink, navOptions } from '../app/src/lib/navigation'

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

describe('navOptions', () => {
  const spot = { name: 'Köln Hbf', lat: 50.9430511, lon: 6.9589 }
  const apps = (o: { app: string }[]) => o.map((x) => x.app)

  it('offers several apps, Google first off Apple devices', () => {
    expect(apps(navOptions(spot, 'web'))).toEqual(['google', 'apple', 'citymapper', 'here', 'osm'])
  })

  it('puts Apple Maps first on Apple devices', () => {
    expect(apps(navOptions(spot, 'ios'))[0]).toBe('apple')
    expect(apps(navOptions(spot, 'web', true))[0]).toBe('apple')
  })

  it("adds Android's app chooser on Android", () => {
    const geo = navOptions(spot, 'android').find((o) => o.app === 'geo')!
    expect(geo.href.startsWith('geo:50.943051,6.958900?q=')).toBe(true)
    expect(decodeURIComponent(geo.href.split('?q=')[1])).toBe('50.943051,6.958900(Köln Hbf)')
  })

  it('leads every app to the spot of the stop', () => {
    const o = Object.fromEntries(navOptions(spot, 'android').map((x) => [x.app, x.href]))
    expect(params(o.apple).get('daddr')).toBe('50.943051,6.958900')
    expect(params(o.apple).get('dirflg')).toBe('w')
    expect(params(o.citymapper).get('endcoord')).toBe('50.943051,6.958900')
    expect(o.here).toContain('/r/mylocation/50.943051,6.958900,')
    expect(o.osm).toContain('route=%3B50.943051%2C6.958900')
  })

  it('searches by name without a spot and leaves out HERE', () => {
    const options = navOptions({ name: 'Bonn Hbf' }, 'web')
    expect(apps(options)).not.toContain('here')
    const o = Object.fromEntries(options.map((x) => [x.app, x.href]))
    expect(params(o.apple).get('daddr')).toBe('Bonn Hbf')
    expect(params(o.citymapper).get('endaddress')).toBe('Bonn Hbf')
    expect(params(o.osm).get('query')).toBe('Bonn Hbf')
  })
})
