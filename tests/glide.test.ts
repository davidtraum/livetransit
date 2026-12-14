import { describe, expect, it } from 'vitest'
import { distance, positionAt, prepareSegment, type PreparedSegment } from '../shared/geo'
import { CATCH_UP_SECONDS, GLIDE_MS, Glides, MAX_GLIDE_METERS, MAX_LEAD_SECONDS, type NewData } from '../shared/glide'
import { encodePolyline, type LonLat } from '../shared/polyline'
import { secondsUntil } from '../shared/route'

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

// one hop running east along 50°N, about 2.9 km
const W: LonLat = [8.0, 50.0]
const E: LonLat = [8.04, 50.0]
const hop = (dep: number, arr: number): PreparedSegment[] => [
  prepareSegment({ dep, arr, from: 'W', to: 'E', poly: encodePolyline([W, E]) }, 5),
]
const at = (segs: PreparedSegment[], t: number) => positionAt(segs, t)!.pos
/** The new data as the app hands it over at server time `now`. */
const data = (segs: PreparedSegment[], now: number): NewData => ({
  position: (t) => positionAt(segs, t)?.pos ?? null,
  secondsUntil: (p) => secondsUntil(segs, p, now, 100),
})
// server time 1100 is glide time 0; both run on together
const T0 = 1100
const ms = (t: number) => (t - T0) * 1000
/** Where the app draws the vehicle at server time `t`. */
const drawn = (g: Glides, segs: PreparedSegment[], t: number) => g.apply('t1', at(segs, t + g.lead('t1', ms(t))), ms(t))

describe('Glides.change', () => {
  it('waits for newer data that has the vehicle further back instead of going back', () => {
    const old = hop(1000, 1200)
    // a minute later at the end of the hop: halfway at 1100 says the old data, 30 s further back the new one
    const late = hop(1000, 1260)
    const g = new Glides()
    const before = at(old, T0)
    g.change('t1', before, data(late, T0), T0, 0)
    expect(g.lead('t1', 0)).toBeCloseTo(30, 0)
    expect(distance(drawn(g, late, T0), before)).toBeLessThan(0.5)

    // it goes on at half speed, never back, until the data has caught up
    expect(g.lead('t1', ms(T0 + 30))).toBeCloseTo(15, 0)
    expect(g.lead('t1', ms(T0 + 60))).toBe(0)
    let x = before[0]
    for (let t = T0 + 1; t <= T0 + 70; t++) {
      const p = drawn(g, late, t)
      expect(p[0]).toBeGreaterThan(x)
      x = p[0]
    }
    expect(drawn(g, late, T0 + 70)).toEqual(at(late, T0 + 70))
    expect(g.size).toBe(0)
  })

  it('stands still while its data is a minute or more behind', () => {
    const old = hop(1000, 1200)
    // departed a minute later: reaches where the old data has it only at 1160
    const late = hop(1060, 1260)
    const g = new Glides()
    const before = at(old, T0)
    g.change('t1', before, data(late, T0), T0, 0)
    expect(g.lead('t1', 0)).toBeCloseTo(60, 0)
    for (const t of [T0 + 1, T0 + 30, T0 + 59]) expect(distance(drawn(g, late, t), before)).toBeLessThan(0.5)
    // then on with its data
    expect(drawn(g, late, T0 + 70)).toEqual(at(late, T0 + 70))
  })

  it('catches up within a minute when it has to wait less', () => {
    const g = new Glides()
    g.change('t1', at(hop(1000, 1200), T0), data(hop(1000, 1300), T0), T0, 0)
    // halfway at 1100, by the new data only at 1150: 50 s are made up within the minute
    expect(g.lead('t1', 0)).toBeCloseTo(50, 0)
    expect(g.lead('t1', ms(T0 + CATCH_UP_SECONDS - 1))).toBeGreaterThan(0)
    expect(g.lead('t1', ms(T0 + CATCH_UP_SECONDS))).toBe(0)
  })

  it('goes back when the newer data is much further behind', () => {
    const old = hop(1000, 1200)
    const muchLater = hop(1000 + MAX_LEAD_SECONDS + 60, 1200 + MAX_LEAD_SECONDS + 60)
    const g = new Glides()
    const before = at(old, T0)
    expect(distance(before, at(muchLater, T0))).toBeLessThan(MAX_GLIDE_METERS)
    g.change('t1', before, data(muchLater, T0), T0, 0)
    expect(g.lead('t1', 0)).toBe(0)
    // it glides back from where it was
    expect(distance(drawn(g, muchLater, T0), before)).toBeLessThan(0.5)
    expect(drawn(g, muchLater, T0 + GLIDE_MS / 1000)).toEqual(at(muchLater, T0 + GLIDE_MS / 1000))
  })

  it('glides forward to newer data that has it further ahead', () => {
    const old = hop(1000, 1200)
    const early = hop(1000, 1150)
    const g = new Glides()
    const before = at(old, T0)
    g.change('t1', before, data(early, T0), T0, 0)
    expect(g.lead('t1', 0)).toBe(0)
    expect(distance(drawn(g, early, T0), before)).toBeLessThan(0.5)
    expect(drawn(g, early, T0 + 1)).toEqual(at(early, T0 + 1))
  })

  it('stops waiting when newer data has it where it is drawn', () => {
    const g = new Glides()
    const late = hop(1000, 1260)
    g.change('t1', at(hop(1000, 1200), T0), data(late, T0), T0, 0)
    // ten seconds on, the delay is gone again
    const t = T0 + 10
    const before = at(late, t + g.lead('t1', ms(t)))
    const p = drawn(g, late, t)
    const onTime = hop(1000, 1200)
    g.change('t1', before, data(onTime, t), t, ms(t))
    expect(g.lead('t1', ms(t))).toBe(0)
    expect(distance(drawn(g, onTime, t), p)).toBeLessThan(0.5)
    expect(drawn(g, onTime, t + 1)).toEqual(at(onTime, t + 1))
  })

  it('goes on waiting as before when newer data has it where the old one did', () => {
    const late = hop(1000, 1260)
    const g = new Glides()
    g.change('t1', at(hop(1000, 1200), T0), data(late, T0), T0, 0)
    const t = T0 + 20
    const lead = g.lead('t1', ms(t))
    g.change('t1', at(late, t + lead), data(hop(1000, 1260), t), t, ms(t))
    expect(g.lead('t1', ms(t))).toBe(lead)
    expect(g.lead('t1', ms(T0 + 60))).toBe(0)
  })

  it('keeps waiting while shared GPS moves it a bit', () => {
    const late = hop(1000, 1260)
    const g = new Glides()
    g.change('t1', at(hop(1000, 1200), T0), data(late, T0), T0, 0)
    const t = T0 + 10
    const lead = g.lead('t1', ms(t))
    const before = at(late, t + lead)
    g.start('t1', before, [before[0], before[1] + 0.0001], ms(t))
    expect(g.lead('t1', ms(t))).toBe(lead)
  })

  it('remembers vehicles until they have caught up with their data', () => {
    const g = new Glides()
    g.change('t1', at(hop(1000, 1200), T0), data(hop(1000, 1260), T0), T0, 0)
    g.prune(ms(T0 + 30))
    expect(g.size).toBe(1)
    g.prune(ms(T0 + 60))
    expect(g.size).toBe(0)
  })
})

describe('secondsUntil', () => {
  // W → M (1000 – 1100), stands at M until 1160, M → E (1160 – 1260)
  const M: LonLat = [8.02, 50.0]
  const route = [
    prepareSegment({ dep: 1000, arr: 1100, from: 'W', to: 'M', poly: encodePolyline([W, M]) }, 5),
    prepareSegment({ dep: 1160, arr: 1260, from: 'M', to: 'E', poly: encodePolyline([M, E]) }, 5),
  ]
  const between = (a: LonLat, b: LonLat, k: number): LonLat => [a[0] + (b[0] - a[0]) * k, a[1]]

  it('tells when the vehicle gets to a place ahead of it', () => {
    expect(secondsUntil(route, between(W, M, 0.5), 1020, 50)).toBeCloseTo(30, 0)
    expect(secondsUntil(route, between(M, E, 0.25), 1120, 50)).toBeCloseTo(65, 0)
  })

  it('is 0 once it is there or past it', () => {
    expect(secondsUntil(route, between(W, M, 0.5), 1080, 50)).toBe(0)
    expect(secondsUntil(route, M, 1130, 50)).toBe(0)
  })

  it('counts a place just past a stop from the departure there', () => {
    expect(secondsUntil(route, between(M, E, 0.01), 1130, 50)).toBeCloseTo(31, 0)
  })

  it('is null off the route', () => {
    expect(secondsUntil(route, [8.02, 50.01], 1000, 50)).toBeNull()
  })
})
