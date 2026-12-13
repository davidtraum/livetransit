import { describe, expect, it } from 'vitest'
import { distance } from '../shared/geo'
import { FrameClock, GLIDE_MS, Glides, MAX_FRAME_MS, MAX_GLIDE_METERS } from '../shared/glide'
import type { LonLat } from '../shared/polyline'

// about 140 m apart (0.002° of latitude)
const A: LonLat = [8.68, 50.11]
const B: LonLat = [8.68, 50.112]

describe('Glides', () => {
  it('draws a vehicle without a glide where its data puts it', () => {
    expect(new Glides().apply('t1', A, 0)).toEqual(A)
  })

  it('starts from where the vehicle was and arrives at the new position after the glide', () => {
    const g = new Glides()
    g.start('t1', A, B, 1000)
    expect(distance(g.apply('t1', B, 1000), A)).toBeLessThan(0.01)
    const half = g.apply('t1', B, 1000 + GLIDE_MS / 2)
    expect(distance(half, A)).toBeGreaterThan(10)
    expect(distance(half, B)).toBeGreaterThan(10)
    expect(g.apply('t1', B, 1000 + GLIDE_MS)).toEqual(B)
    expect(g.size).toBe(0)
  })

  it('keeps moving with the data while it glides', () => {
    const g = new Glides()
    g.start('t1', A, B, 0)
    // the data moves the vehicle on by the same amount: the drawn point moves along with it
    const moved: LonLat = [B[0] + 0.001, B[1]]
    const p1 = g.apply('t1', B, GLIDE_MS / 4)
    const p2 = g.apply('t1', moved, GLIDE_MS / 4)
    expect(p2[0] - p1[0]).toBeCloseTo(0.001, 9)
    expect(p2[1]).toBeCloseTo(p1[1], 9)
  })

  it('does not jump when the data changes again in the middle of a glide', () => {
    const g = new Glides()
    g.start('t1', A, B, 0)
    const drawn = g.apply('t1', B, 300)
    const C: LonLat = [8.681, 50.111]
    g.start('t1', B, C, 300)
    expect(distance(g.apply('t1', C, 300), drawn)).toBeLessThan(0.01)
    expect(g.apply('t1', C, 300 + GLIDE_MS)).toEqual(C)
  })

  it('lets a running glide go on when new data puts the vehicle where it was', () => {
    const g = new Glides()
    g.start('t1', A, B, 0)
    const before = g.apply('t1', B, 400)
    g.start('t1', B, B, 400)
    expect(g.apply('t1', B, 400)).toEqual(before)
  })

  it('shows large jumps as they are', () => {
    const g = new Glides()
    const far: LonLat = [A[0], A[1] + 0.05]
    expect(distance(A, far)).toBeGreaterThan(MAX_GLIDE_METERS)
    g.start('t1', A, far, 0)
    expect(g.apply('t1', far, 0)).toEqual(far)
    expect(g.size).toBe(0)
  })

  it('keeps vehicles apart', () => {
    const g = new Glides()
    g.start('t1', A, B, 0)
    expect(g.apply('t2', B, 0)).toEqual(B)
  })

  it('forgets finished glides of vehicles that are not drawn any more', () => {
    const g = new Glides()
    g.start('t1', A, B, 0)
    g.start('t2', A, B, 500)
    g.prune(GLIDE_MS + 100)
    expect(g.size).toBe(1)
  })
})

describe('FrameClock', () => {
  it('advances with the frames, a slow frame by at most MAX_FRAME_MS', () => {
    const c = new FrameClock()
    c.tick(1000)
    expect(c.now()).toBe(0)
    c.tick(1016)
    expect(c.now()).toBe(16)
    c.tick(1816) // the main thread was busy for 800 ms
    expect(c.now()).toBe(16 + MAX_FRAME_MS)
  })

  it('lets a glide survive a stalled frame', () => {
    const c = new FrameClock()
    const g = new Glides()
    c.tick(0)
    g.start('t1', [7, 51], [7.0005, 51], c.now())
    c.tick(800)
    const p = g.apply('t1', [7.0005, 51], c.now())
    expect(p[0]).toBeLessThan(7.0004)
  })
})
