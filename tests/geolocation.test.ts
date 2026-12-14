import { afterEach, describe, expect, it, vi } from 'vitest'
import { classifyLocationError, isPermissionError, LocationError, locationMessageKey } from '../app/src/composables/useGeolocation'

function stubPermission(state: PermissionState | null) {
  vi.stubGlobal('navigator', {
    permissions: state ? { query: async () => ({ state }) } : undefined,
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('location errors', () => {
  it('only treats code 1 as a permission problem, not timeouts', () => {
    expect(isPermissionError({ code: 1, message: 'User denied Geolocation' })).toBe(true)
    expect(isPermissionError({ code: 2, message: 'Position unavailable' })).toBe(false)
    expect(isPermissionError({ code: 3, message: 'Timeout expired' })).toBe(false)
    expect(isPermissionError(new Error('Location permission was denied'))).toBe(true)
  })

  it('reports a timeout as unavailable, not as denied', async () => {
    stubPermission('granted')
    expect((await classifyLocationError({ code: 3 })).problem).toBe('unavailable')
  })

  it('reports a device block when the site itself is allowed', async () => {
    stubPermission('granted')
    expect((await classifyLocationError({ code: 1 })).problem).toBe('blocked')
  })

  it('reports a refused site permission as denied', async () => {
    stubPermission('denied')
    expect((await classifyLocationError({ code: 1 })).problem).toBe('denied')
    stubPermission(null)
    expect((await classifyLocationError({ code: 1 })).problem).toBe('denied')
  })

  it('picks the matching message', () => {
    expect(locationMessageKey(new LocationError('blocked'))).toBe('location.blocked')
    expect(locationMessageKey(new Error('x'))).toBe('location.unavailable')
  })
})
