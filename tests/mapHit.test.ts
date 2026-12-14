import { describe, expect, it } from 'vitest'
import { pickHit, type MapHit } from '@/lib/mapHit'

const none = { trip: null, stop: null }
const trip = (id: string, dist: number, z: number[]): MapHit => ({ kind: 'trip', id, dist, z })

describe('pickHit', () => {
  it('returns nothing without hits', () => {
    expect(pickHit([], none)).toBeNull()
  })

  it('prefers the closest feature', () => {
    expect(pickHit([trip('rb26', 10, [5, 7]), trip('s12', 2, [5, 6])], none)?.id).toBe('s12')
  })

  it('opens the vehicle painted on top when two lie on the same spot', () => {
    // the S-Bahn is listed first, but the RB is drawn above it
    expect(pickHit([trip('s12', 4, [5, 6, 0]), trip('rb26', 4, [5, 7, 3])], none)?.id).toBe('rb26')
    // same priority: the one drawn later wins
    expect(pickHit([trip('a', 4, [5, 7, 9]), trip('b', 4, [5, 7, 2])], none)?.id).toBe('a')
  })

  it('ranks vehicles above stations they stand on', () => {
    const stop: MapHit = { kind: 'stop', id: 'hbf', dist: 3, z: [1, 9] }
    expect(pickHit([stop, trip('rb26', 4, [5, 7])], none)?.id).toBe('rb26')
  })

  it('opens the vehicle beneath when the top one is already selected', () => {
    const hits = [trip('rb26', 4, [6]), trip('s12', 4, [5, 6, 0]), trip('rb26', 4, [5, 7, 3])]
    expect(pickHit(hits, { trip: 'rb26', stop: null })?.id).toBe('s12')
  })

  it('keeps the selected vehicle when nothing lies beneath it', () => {
    const stop: MapHit = { kind: 'stop', id: 'hbf', dist: 4, z: [1] }
    expect(pickHit([trip('rb26', 4, [6]), stop], { trip: 'rb26', stop: null })?.id).toBe('rb26')
  })
})
