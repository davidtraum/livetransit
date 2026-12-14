import { describe, expect, it } from 'vitest'
import { distance, nextStand, positionAt, prepareSegment, type PreparedSegment } from '../shared/geo'
import { GLIDE_MS, Glides, MAX_GLIDE_METERS, MAX_LEAD_SECONDS, type NewData } from '../shared/glide'
import { encodePolyline, type LonLat } from '../shared/polyline'
import { secondsAhead } from '../shared/route'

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

// east along 50°N: W → M (about 1.4 km), a stop at M, M → E
const W: LonLat = [8.0, 50.0]
const M: LonLat = [8.02, 50.0]
const E: LonLat = [8.04, 50.0]
/** Runs W → M from `depW` to `arrM`, stands at M until `depM`, M → E until `arrE`. */
const run = (arrM: number, depM: number, arrE: number, depW = 1000): PreparedSegment[] => [
  prepareSegment({ dep: depW, arr: arrM, from: 'W', to: 'M', poly: encodePolyline([W, M]) }, 5),
  prepareSegment({ dep: depM, arr: arrE, from: 'M', to: 'E', poly: encodePolyline([M, E]) }, 5),
]
const onTime = () => run(1200, 1260, 1460)
// a minute late at M and E
const late = () => run(1260, 1320, 1520)
const at = (segs: PreparedSegment[], t: number) => positionAt(segs, t)!.pos
/** The new data as the app hands it over at server time `now`. */
const data = (segs: PreparedSegment[], now: number): NewData => ({
  position: (t) => positionAt(segs, t)?.pos ?? null,
  secondsAhead: (p) => secondsAhead(segs, p, now, 100),
  nextStand: (t) => nextStand(segs, t),
})
// server time 1100 is glide time 0; both run on together
const T0 = 1100
const ms = (t: number) => (t - T0) * 1000
/** Where the app draws the vehicle at server time `t`. */
const drawn = (g: Glides, segs: PreparedSegment[], t: number) => g.apply('t1', at(segs, t + g.lead('t1', ms(t))), ms(t))
/** Draws it every second from `from` to `to`: it must never go back (west). */
function expectOnlyForward(g: Glides, segs: PreparedSegment[], from: number, to: number) {
  let x = -Infinity
  for (let t = from; t <= to; t++) {
    const p = drawn(g, segs, t)
    expect(p[0]).toBeGreaterThanOrEqual(x)
    x = p[0]
  }
}

describe('Glides.change', () => {
  it('stays where it is drawn when newer data has it further back, and waits at the next stop', () => {
    const g = new Glides()
    const before = at(onTime(), T0)
    g.change('t1', before, data(late(), T0), T0, 0)
    // halfway to M at 1100 says the old data, the new one only at 1130
    expect(g.lead('t1', 0)).toBeCloseTo(30, 0)
    expect(distance(drawn(g, late(), T0), before)).toBeLessThan(0.5)
    // it goes on at almost its own speed ...
    const speed = distance(drawn(g, late(), T0 + 10), before) / 10
    const own = distance(W, M) / 260
    expect(speed).toBeCloseTo(own * 0.9, 1)
    // ... stands at M from about 1244 on, until the new data gets there too (1260) and departs with it (1320)
    for (const t of [T0 + 150, T0 + 159]) expect(distance(drawn(g, late(), t), M)).toBeLessThan(1)
    expect(g.lead('t1', ms(T0 + 160))).toBe(0)
    expect(drawn(g, late(), 1330)).toEqual(at(late(), 1330))
    expect(g.size).toBe(0)
  })

  it('never goes back on the way', () => {
    const g = new Glides()
    g.change('t1', at(onTime(), T0), data(late(), T0), T0, 0)
    expectOnlyForward(g, late(), T0, T0 + 300)
  })

  it('stands at the stop it is drawn at until its data gets there', () => {
    const t = 1210
    const g = new Glides()
    // at M says the old data, 50 s before the new one gets there
    g.change('t1', at(onTime(), t), data(late(), t), t, ms(t))
    expect(g.lead('t1', ms(t))).toBeCloseTo(50, 0)
    for (const s of [0, 20, 49]) expect(distance(drawn(g, late(), t + s), M)).toBeLessThan(1)
    expect(g.lead('t1', ms(t + 50))).toBe(0)
  })

  it('stays where it is drawn when newer data has it further ahead, and catches up a bit faster', () => {
    const early = run(1150, 1210, 1410)
    const g = new Glides()
    const before = at(onTime(), T0)
    g.change('t1', before, data(early, T0), T0, 0)
    // the new data was halfway to M at 1075
    expect(g.lead('t1', 0)).toBeCloseTo(-25, 0)
    expect(distance(drawn(g, early, T0), before)).toBeLessThan(0.5)
    expectOnlyForward(g, early, T0, T0 + 200)
    expect(g.lead('t1', ms(T0 + 130))).toBe(0)
    expect(drawn(g, early, T0 + 131)).toEqual(at(early, T0 + 131))
  })

  it('goes over when the newer data has it much further away', () => {
    const d = MAX_LEAD_SECONDS + 30
    const muchLater = run(1200 + d, 1260 + d, 1460 + d, 1000 + d)
    const g = new Glides()
    const before = at(onTime(), T0)
    expect(distance(before, at(muchLater, T0))).toBeLessThan(MAX_GLIDE_METERS)
    g.change('t1', before, data(muchLater, T0), T0, 0)
    expect(g.lead('t1', 0)).toBe(0)
    // it glides there from where it was
    expect(distance(drawn(g, muchLater, T0), before)).toBeLessThan(0.5)
    expect(drawn(g, muchLater, T0 + GLIDE_MS / 1000)).toEqual(at(muchLater, T0 + GLIDE_MS / 1000))
  })

  it('stays where it is drawn when newer data changes again', () => {
    const g = new Glides()
    g.change('t1', at(onTime(), T0), data(late(), T0), T0, 0)
    // ten seconds on, the delay is gone again
    const t = T0 + 10
    const before = at(late(), t + g.lead('t1', ms(t)))
    const p = drawn(g, late(), t)
    g.change('t1', before, data(onTime(), t), t, ms(t))
    expect(distance(drawn(g, onTime(), t), p)).toBeLessThan(0.5)
    expectOnlyForward(g, onTime(), t, t + 200)
    expect(drawn(g, onTime(), t + 200)).toEqual(at(onTime(), t + 200))
  })

  it('goes on as before when newer data has it where the old one did', () => {
    const g = new Glides()
    g.change('t1', at(onTime(), T0), data(late(), T0), T0, 0)
    const t = T0 + 20
    const lead = g.lead('t1', ms(t))
    g.change('t1', at(late(), t + lead), data(late(), t), t, ms(t))
    expect(g.lead('t1', ms(t))).toBe(lead)
    expect(g.lead('t1', ms(T0 + 160))).toBe(0)
  })

  it('keeps its lead while shared GPS moves it a bit', () => {
    const g = new Glides()
    g.change('t1', at(onTime(), T0), data(late(), T0), T0, 0)
    const t = T0 + 10
    const lead = g.lead('t1', ms(t))
    const before = at(late(), t + lead)
    g.start('t1', before, [before[0], before[1] + 0.0001], ms(t))
    expect(g.lead('t1', ms(t))).toBe(lead)
  })

  it('remembers vehicles until their data has caught up', () => {
    const g = new Glides()
    g.change('t1', at(onTime(), T0), data(late(), T0), T0, 0)
    g.prune(ms(T0 + 100))
    expect(g.size).toBe(1)
    g.prune(ms(T0 + 160))
    expect(g.size).toBe(0)
  })
})

describe('secondsAhead', () => {
  const route = onTime()
  const between = (a: LonLat, b: LonLat, k: number): LonLat => [a[0] + (b[0] - a[0]) * k, a[1]]

  it('tells how far ahead of the vehicle a place lies', () => {
    expect(secondsAhead(route, between(W, M, 0.5), 1020, 50)).toBeCloseTo(80, 0)
    expect(secondsAhead(route, between(M, E, 0.25), 1220, 50)).toBeCloseTo(90, 0)
  })

  it('is negative behind it and 0 at the stop it stands at', () => {
    expect(secondsAhead(route, between(W, M, 0.5), 1130, 50)).toBeCloseTo(-30, 0)
    expect(secondsAhead(route, M, 1230, 50)).toBe(0)
  })

  it('counts a place just past a stop from the departure there', () => {
    expect(secondsAhead(route, between(M, E, 0.01), 1230, 50)).toBeCloseTo(32, 0)
  })

  it('is null off the route', () => {
    expect(secondsAhead(route, [8.02, 50.01], 1000, 50)).toBeNull()
  })
})

describe('nextStand', () => {
  const route = onTime()

  it('is the next arrival while the vehicle runs', () => {
    expect(nextStand(route, 1100)).toBe(1200)
    expect(nextStand(route, 1300)).toBe(1460)
  })

  it('is right away while it stands', () => {
    expect(nextStand(route, 990)).toBe(990)
    expect(nextStand(route, 1230)).toBe(1230)
    expect(nextStand(route, 1500)).toBe(1500)
  })
})
