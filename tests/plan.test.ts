import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/src/index'
import { buildJourneyPlan, parseVias } from '../worker/src/plan'
import { resetUpstreamState, type UpPlace, type UpPlanLeg } from '../worker/src/upstream'

const iso = (s: number) => new Date(s * 1000).toISOString()

function place(name: string, over: Partial<UpPlace> = {}): UpPlace {
  return { name, lat: 50, lon: 8, ...over }
}

function ride(over: Partial<UpPlanLeg> & { dep: number; arr: number }): UpPlanLeg {
  const { dep, arr, ...rest } = over
  return {
    mode: 'HIGHSPEED_RAIL',
    tripId: 'trip-ice',
    displayName: 'ICE 316',
    headsign: 'Bruxelles Midi',
    agencyName: 'DB Fernverkehr AG',
    realTime: true,
    startTime: iso(dep),
    endTime: iso(arr),
    from: place('Frankfurt Hbf', { departure: iso(dep), scheduledDeparture: iso(dep), track: '1' }),
    to: place('Köln Hbf', { arrival: iso(arr), scheduledArrival: iso(arr - 120), track: '5', scheduledTrack: '4' }),
    tripFrom: place('Frankfurt Hbf', { departure: iso(dep - 600), scheduledDeparture: iso(dep - 600) }),
    tripTo: place('Bruxelles Midi', { arrival: iso(arr + 3600), scheduledArrival: iso(arr + 3600) }),
    ...rest,
  }
}

function walk(dep: number, arr: number, from: string, to: string, distance?: number): UpPlanLeg {
  return { mode: 'WALK', startTime: iso(dep), endTime: iso(arr), from: place(from), to: place(to), distance }
}

describe('buildJourneyPlan', () => {
  it('turns legs into rides and walks with realtime, tracks and the run of the vehicle', () => {
    const plan = buildJourneyPlan({
      itineraries: [
        {
          startTime: iso(1000),
          endTime: iso(5200),
          transfers: 0,
          legs: [
            walk(1000, 1060, 'START', 'Frankfurt Hbf', 80),
            ride({ dep: 1060, arr: 5140 }),
            walk(5140, 5140, 'Köln Hbf', 'Köln Hbf'),
            walk(5140, 5200, 'Köln Hbf', 'END'),
          ],
        },
      ],
      previousPageCursor: 'EARLIER|100',
      nextPageCursor: 'LATER|200',
    })
    expect(plan.earlier).toBe('EARLIER|100')
    expect(plan.later).toBe('LATER|200')
    const [j] = plan.journeys
    expect(j).toMatchObject({ dep: 1000, arr: 5200, transfers: 0 })
    // the zero-length walk is dropped, placeholder names become null
    expect(j.legs.map((l) => l.kind)).toEqual(['walk', 'transit', 'walk'])
    expect(j.legs[0]).toMatchObject({ kind: 'walk', from: null, to: 'Frankfurt Hbf', distance: 80 })
    expect(j.legs[2]).toMatchObject({ kind: 'walk', from: 'Köln Hbf', to: null })
    expect(j.legs[1]).toMatchObject({
      kind: 'transit',
      tripId: 'trip-ice',
      line: 'ICE 316',
      mode: 'longdistance',
      headsign: 'Bruxelles Midi',
      from: { name: 'Frankfurt Hbf', time: 1060, scheduled: 1060, track: '1', trackChanged: false },
      to: { name: 'Köln Hbf', time: 5140, scheduled: 5020, track: '5', trackChanged: true },
      runStart: 460,
      runEnd: 8740,
    })
  })

  it('gives every stop its id: to plan on from where a ride is boarded or left, and to open the stops in between', () => {
    const plan = buildJourneyPlan({
      itineraries: [
        {
          startTime: iso(1000),
          endTime: iso(5000),
          transfers: 0,
          legs: [
            ride({
              dep: 1000,
              arr: 5000,
              from: place('Frankfurt Hbf', { stopId: 'de:6412:10', departure: iso(1000), scheduledDeparture: iso(1000) }),
              to: place('Köln Hbf', { arrival: iso(5000), scheduledArrival: iso(5000) }),
              intermediateStops: [place('Siegburg/Bonn', { stopId: 'de:5382:1', arrival: iso(3000), scheduledArrival: iso(3000) })],
            }),
          ],
        },
      ],
    })
    const leg = plan.journeys[0].legs[0]
    if (leg.kind !== 'transit') throw new Error('ride expected')
    expect(leg.from.id).toBe('de:6412:10')
    expect(leg.to.id).toBeNull()
    expect(leg.intermediate[0].id).toBe('de:5382:1')
  })

  it('takes the timetable ends of a connection from its rides, not from walks shifted by a delay', () => {
    // train planned 2940 → 4680, running 29 min late (1740 s); walks of 120 s on both ends
    const late = ride({
      dep: 4680,
      arr: 6420,
      from: place('Wuppertal-Oberbarmen', { departure: iso(4680), scheduledDeparture: iso(2940) }),
      to: place('Düsseldorf Hbf', { arrival: iso(6420), scheduledArrival: iso(4680) }),
    })
    const plan = buildJourneyPlan({
      itineraries: [
        {
          startTime: iso(4560),
          endTime: iso(6540),
          transfers: 0,
          legs: [
            { ...walk(4560, 4680, 'START', 'Wuppertal-Oberbarmen'), scheduledStartTime: iso(4560) },
            late,
            { ...walk(6420, 6540, 'Düsseldorf Hbf', 'END'), scheduledEndTime: iso(6540) },
          ],
        },
      ],
    })
    expect(plan.journeys[0]).toMatchObject({ dep: 4560, arr: 6540, scheduledDep: 2820, scheduledArr: 4800 })
  })

  it('drops connections with vehicles the app cannot show and sorts by departure', () => {
    const plan = buildJourneyPlan({
      itineraries: [
        { startTime: iso(3000), endTime: iso(4000), transfers: 0, legs: [ride({ dep: 3000, arr: 4000 })] },
        { startTime: iso(2000), endTime: iso(3000), transfers: 0, legs: [ride({ dep: 2000, arr: 3000, mode: 'FERRY' })] },
        { startTime: iso(1000), endTime: iso(4500), transfers: 0, legs: [ride({ dep: 1000, arr: 4500, tripId: 'trip-2' })] },
      ],
    })
    expect(plan.journeys.map((j) => j.dep)).toEqual([1000, 3000])
    expect(plan.earlier).toBeNull()
  })

  it('falls back to the direct walk when there is no ride', () => {
    const plan = buildJourneyPlan({
      itineraries: [],
      direct: [{ startTime: iso(0), endTime: iso(600), transfers: 0, legs: [walk(0, 600, 'START', 'END', 700)] }],
    })
    expect(plan.journeys).toHaveLength(1)
    expect(plan.journeys[0].legs[0]).toMatchObject({ kind: 'walk', distance: 700 })
  })

  it('works out how far a walk is when MOTIS does not say (the footpath of a change)', () => {
    const leg = (over: Partial<UpPlanLeg>) => ({ ...walk(0, 480, 'Köln Hbf', 'Köln Messe/Deutz'), ...over })
    const plan = (l: UpPlanLeg) => buildJourneyPlan({ itineraries: [], direct: [{ startTime: iso(0), endTime: iso(480), transfers: 0, legs: [l] }] })
    // straight line: 0.002° of latitude is about 222 m
    const straight = plan(leg({ from: place('Köln Hbf', { lat: 50.942 }), to: place('Köln Messe/Deutz', { lat: 50.944 }) }))
    expect((straight.journeys[0].legs[0] as { distance: number }).distance).toBeCloseTo(222, -1)
    // both ends at the same place: no distance rather than "0 m"
    expect(plan(leg({})).journeys[0].legs[0]).toMatchObject({ kind: 'walk', distance: null })
  })
})

describe('parseVias', () => {
  const parse = (query: string, from = 'stop-a', to = 'stop-b') => parseVias(new URLSearchParams(query), from, to)

  it('reads up to two via stops in order, each with its minimum stay', () => {
    expect(parse('')).toEqual([])
    expect(parse('via=stop-v')).toEqual([{ id: 'stop-v', stay: 0 }])
    expect(parse('via=stop-v&via=stop-w&viaStay=0&viaStay=30')).toEqual([
      { id: 'stop-v', stay: 0 },
      { id: 'stop-w', stay: 30 },
    ])
  })

  it('rejects too many vias, coordinates and stays that do not fit', () => {
    expect(parse('via=v1&via=v2&via=v3')).toBeNull()
    expect(parse('via=50.1,8.6')).toBeNull()
    expect(parse('via=')).toBeNull()
    expect(parse('via=v1&via=v2&viaStay=10')).toBeNull()
    expect(parse('via=v1&viaStay=-5')).toBeNull()
    expect(parse('via=v1&viaStay=1.5')).toBeNull()
    expect(parse('via=v1&viaStay=')).toBeNull()
    expect(parse('via=v1&viaStay=1441')).toBeNull()
    expect(parse('viaStay=10')).toBeNull()
  })

  it('rejects the same stop twice in a row', () => {
    expect(parse('via=stop-a')).toBeNull()
    expect(parse('via=stop-b')).toBeNull()
    expect(parse('via=v1&via=v1')).toBeNull()
    // coming back through a stop later is fine
    expect(parse('via=v1&via=stop-a')).toEqual([
      { id: 'v1', stay: 0 },
      { id: 'stop-a', stay: 0 },
    ])
  })
})

describe('GET /api/plan', () => {
  const env = { UPSTREAM_BASE: 'https://upstream.test', USER_AGENT: 'test' } as Env
  const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext
  const get = (path: string) =>
    worker.fetch(new Request(`https://api.test${path}`) as Parameters<typeof worker.fetch>[0], env, ctx)

  afterEach(() => {
    vi.unstubAllGlobals()
    resetUpstreamState()
  })

  it('asks the upstream for supported modes at a whole minute and passes cursors through', async () => {
    const calls: URL[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (u: URL) => {
        calls.push(new URL(u))
        return Response.json({ itineraries: [], nextPageCursor: 'LATER|5' })
      }),
    )
    const res = await get('/api/plan?from=stop-a&to=50.1,8.6&time=1797063325&arriveBy=1')
    expect(res.status).toBe(200)
    expect(((await res.json()) as { later: string }).later).toBe('LATER|5')
    const q = calls[0].searchParams
    expect(calls[0].pathname).toBe('/api/v6/plan')
    expect(q.get('fromPlace')).toBe('stop-a')
    expect(q.get('toPlace')).toBe('50.1,8.6')
    expect(q.get('time')).toBe(new Date(1797063300 * 1000).toISOString())
    expect(q.get('arriveBy')).toBe('true')
    expect(q.get('transitModes')).toContain('HIGHSPEED_RAIL')
    expect(q.get('transitModes')).not.toContain('FERRY')
    // the Wuppertal Schwebebahn and other monorails come as OTHER
    expect(q.get('transitModes')!.split(',')).toEqual(expect.arrayContaining(['OTHER', 'AERIAL_LIFT']))

    await get('/api/plan?from=stop-a&to=50.1,8.6&cursor=LATER%7C5')
    expect(calls[1].searchParams.get('pageCursor')).toBe('LATER|5')
  })

  it('passes via stops and their stays on, and caches them apart from the plain search', async () => {
    const calls: URL[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (u: URL) => {
        calls.push(new URL(u))
        return Response.json({ itineraries: [] })
      }),
    )
    const time = 1797063300
    expect((await get(`/api/plan?from=stop-a&to=stop-b&time=${time}`)).status).toBe(200)
    expect(calls[0].searchParams.has('via')).toBe(false)
    expect(calls[0].searchParams.has('viaMinimumStay')).toBe(false)

    expect((await get(`/api/plan?from=stop-a&to=stop-b&time=${time}&via=stop-v&via=stop-w&viaStay=0&viaStay=45`)).status).toBe(200)
    expect(calls).toHaveLength(2)
    expect(calls[1].searchParams.get('via')).toBe('stop-v,stop-w')
    expect(calls[1].searchParams.get('viaMinimumStay')).toBe('0,45')

    // another stay is another search
    await get(`/api/plan?from=stop-a&to=stop-b&time=${time}&via=stop-v&via=stop-w&viaStay=10&viaStay=45`)
    expect(calls).toHaveLength(3)
    expect(calls[2].searchParams.get('viaMinimumStay')).toBe('10,45')

    // without viaStay every via is passed through
    await get(`/api/plan?from=stop-a&to=stop-b&time=${time}&via=stop-v`)
    expect(calls[3].searchParams.get('viaMinimumStay')).toBe('0')
  })

  it('limits the search to the chosen vehicles and caches it apart from the full search', async () => {
    const calls: URL[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (u: URL) => {
        calls.push(new URL(u))
        return Response.json({ itineraries: [] })
      }),
    )
    const time = 1797063900
    expect((await get(`/api/plan?from=stop-a&to=stop-b&time=${time}`)).status).toBe(200)
    expect((await get(`/api/plan?from=stop-a&to=stop-b&time=${time}&modes=bus,regional`)).status).toBe(200)
    expect(calls).toHaveLength(2)
    expect(calls[1].searchParams.get('transitModes')!.split(',').sort()).toEqual(
      ['BUS', 'RAIL', 'REGIONAL_FAST_RAIL', 'REGIONAL_RAIL'].sort(),
    )
    expect((await get(`/api/plan?from=stop-a&to=stop-b&modes=ship`)).status).toBe(400)
    expect((await get(`/api/plan?from=stop-a&to=stop-b&modes=,`)).status).toBe(400)
  })

  it('asks for bicycle transport only when wanted and caches it apart from the plain search', async () => {
    const calls: URL[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (u: URL) => {
        calls.push(new URL(u))
        return Response.json({ itineraries: [] })
      }),
    )
    const time = 1797064500
    expect((await get(`/api/plan?from=stop-a&to=stop-b&time=${time}`)).status).toBe(200)
    expect(calls[0].searchParams.has('requireBikeTransport')).toBe(false)
    expect((await get(`/api/plan?from=stop-a&to=stop-b&time=${time}&bikes=1`)).status).toBe(200)
    expect(calls).toHaveLength(2)
    expect(calls[1].searchParams.get('requireBikeTransport')).toBe('true')
  })

  it('passes changes, time per change and step-free on, caches them apart and rejects bad values', async () => {
    const calls: URL[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (u: URL) => {
        calls.push(new URL(u))
        return Response.json({ itineraries: [] })
      }),
    )
    const time = 1797065100
    expect((await get(`/api/plan?from=stop-a&to=stop-b&time=${time}`)).status).toBe(200)
    const plain = calls[0].searchParams
    for (const p of ['maxTransfers', 'additionalTransferTime', 'pedestrianProfile', 'useRoutedTransfers']) expect(plain.has(p)).toBe(false)

    expect((await get(`/api/plan?from=stop-a&to=stop-b&time=${time}&maxTransfers=0`)).status).toBe(200)
    expect(calls).toHaveLength(2)
    expect(calls[1].searchParams.get('maxTransfers')).toBe('0')

    expect((await get(`/api/plan?from=stop-a&to=stop-b&time=${time}&maxTransfers=2&transferTime=10&accessible=1`)).status).toBe(200)
    expect(calls).toHaveLength(3)
    const q = calls[2].searchParams
    expect(q.get('maxTransfers')).toBe('2')
    expect(q.get('additionalTransferTime')).toBe('10')
    expect(q.get('pedestrianProfile')).toBe('WHEELCHAIR')
    expect(q.get('useRoutedTransfers')).toBe('true')

    for (const bad of ['maxTransfers=-1', 'maxTransfers=11', 'maxTransfers=x', 'transferTime=61', 'transferTime=1.5']) {
      expect((await get(`/api/plan?from=stop-a&to=stop-b&${bad}`)).status).toBe(400)
    }
  })

  it('rejects bad input and reports unknown places as 422', async () => {
    expect((await get('/api/plan?from=a')).status).toBe(400)
    expect((await get('/api/plan?from=a&to=a')).status).toBe(400)
    expect((await get('/api/plan?from=a&to=b&cursor=../x')).status).toBe(400)
    expect((await get('/api/plan?from=a&to=b&via=50.1,8.6')).status).toBe(400)
    expect((await get('/api/plan?from=a&to=b&via=v&via=w&via=x')).status).toBe(400)
    expect((await get('/api/plan?from=a&to=b&via=a')).status).toBe(400)
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'unknown feed id' }, { status: 404 })))
    expect((await get('/api/plan?from=nope&to=b')).status).toBe(422)
  })
})
