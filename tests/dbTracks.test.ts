import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/src/index'
import { boardRequests, DbTracks, evaNumbersNear, planRequests, trainNumber, tripRequests, type CacheFn, type TimetablesApi } from '../worker/src/dbTracks'
import { buildJourneyPlan } from '../worker/src/plan'
import { buildStopBoard } from '../worker/src/stops'
import { berlinStamp, parseTimetable, resetTimetablesState, Timetables, TimetablesError, type IrisStop } from '../worker/src/timetables'
import { resetUpstreamState, type UpItinerary, type UpPlace, type UpPlan, type UpPlanLeg, type UpStopTimes } from '../worker/src/upstream'

const epoch = (iso: string) => Date.parse(iso) / 1000
const NOW = epoch('2026-12-15T10:00:00Z') // 11:00 in Germany

const KOELN = { name: 'Köln Hbf', lat: 50.94303, lon: 6.958729 }
const ANDERNACH = { name: 'Andernach Bahnhof', lat: 50.434544, lon: 7.404839 }
/** Köln Messe/Deutz: one station, three EVA numbers */
const DEUTZ = { name: 'Köln Messe/Deutz', lat: 50.940874, lon: 6.975001 }

const PLAN_KOELN_11 = `<?xml version='1.0' encoding='UTF-8'?>
<timetable station='K&#246;ln Hbf'>
  <s id='-5129358093869307013-2612151016-14'>
    <tl f='N' t='p' o='X1' c='RE' n='28514'/>
    <ar pt='2612151128' pp='1' l='5' ppth='Koblenz Hbf|Andernach|Bonn Hbf|K&#246;ln S&#252;d'/>
    <dp pt='2612151131' pp='1' l='5' ppth='K&#246;ln Messe/Deutz|Wesel'/>
  </s>
  <s id="7111-2612151030-9">
    <tl f="S" t="p" o="800348" c="S" n="31057"/>
    <ar pt="2612151120" pp="11" l="19"/>
    <dp pt="2612151121" pp="11" l="19"/>
  </s>
  <s id="ice-2612150900-12">
    <tl f="F" t="p" o="80" c="ICE" n="16"/>
    <ar pt="2612151140" pp="7"/>
  </s>
</timetable>`

const PLAN_KOELN_10 = `<timetable station="Köln Hbf">
  <s id="rb-2612151000-3">
    <tl c="RB" n="10264"/>
    <ar pt="2612151056" pp="8"/>
    <dp pt="2612151104" pp="8"/>
  </s>
</timetable>`

const FCHG_KOELN = `<timetable station="Köln Hbf" eva="8000207">
  <s id="-5129358093869307013-2612151016-14" eva="8000207">
    <m id="r123" t="h" c="0" ts="2612150900"/>
    <ar ct="2612151135" cp="2" l="5">
      <m id="d1" t="d" c="43" ts="2612151020"/>
    </ar>
  </s>
  <s id="7111-2612151030-9" eva="8000207"><ar ct="2612151124"/></s>
</timetable>`

/** A fake API: XML per path, counting the calls. */
function fakeApi(xml: Record<string, string>) {
  const calls: string[] = []
  const answer = (path: string): IrisStop[] => {
    calls.push(path)
    if (path in xml) return parseTimetable(xml[path])
    return []
  }
  const api: TimetablesApi = {
    plan: async (eva, date, hour) => answer(`plan/${eva}/${date}/${hour}`),
    changes: async (eva) => answer(`fchg/${eva}`),
  }
  return { api, calls }
}

function memoryCache(): CacheFn {
  const store = new Map<string, string>()
  return async (key, _ttl, produce) => {
    const hit = store.get(key)
    if (hit !== undefined) return hit
    const body = await produce()
    store.set(key, body)
    return body
  }
}

const tracks = (api: TimetablesApi) => new DbTracks(api, memoryCache(), () => NOW)

function place(at: { name: string; lat: number; lon: number }, over: Partial<UpPlace> = {}): UpPlace {
  return { ...at, ...over }
}

function leg(over: Partial<UpPlanLeg> & { from: UpPlace; to: UpPlace }): UpPlanLeg {
  return {
    mode: 'REGIONAL_RAIL',
    tripId: 'trip-re5',
    displayName: 'RE5 (28514)',
    tripShortName: '028514',
    startTime: over.from.departure ?? '',
    endTime: over.to.arrival ?? '',
    ...over,
  }
}

/** RE5 28514 Andernach 10:28 → Köln Hbf 11:28 (German time). */
function re5Plan(): UpPlan {
  const from = place(ANDERNACH, { departure: '2026-12-15T09:28:00Z', scheduledDeparture: '2026-12-15T09:28:00Z' })
  const to = place(KOELN, { arrival: '2026-12-15T10:35:00Z', scheduledArrival: '2026-12-15T10:28:00Z' })
  return { itineraries: [{ startTime: from.departure!, endTime: to.arrival!, transfers: 0, legs: [leg({ from, to })] }] }
}

beforeEach(() => resetTimetablesState())

describe('parseTimetable', () => {
  it('reads train number, planned and changed tracks in either quote style', () => {
    const stops = parseTimetable(PLAN_KOELN_11)
    expect(stops).toHaveLength(3)
    expect(stops[0]).toEqual({
      id: '-5129358093869307013-2612151016-14',
      number: '28514',
      category: 'RE',
      ar: { pt: '2612151128', pp: '1' },
      dp: { pt: '2612151131', pp: '1' },
    })
    expect(stops[1]).toMatchObject({ id: '7111-2612151030-9', number: '31057', category: 'S', dp: { pp: '11' } })
  })

  it('takes changes from nested elements and skips messages', () => {
    const stops = parseTimetable(FCHG_KOELN)
    expect(stops[0]).toEqual({ id: '-5129358093869307013-2612151016-14', ar: { cp: '2' } })
    expect(stops[1].ar?.cp).toBeUndefined()
  })

  it('copes with empty and broken answers', () => {
    expect(parseTimetable('')).toEqual([])
    expect(parseTimetable('<timetable/>')).toEqual([])
    expect(parseTimetable('<timetable><s><tl n="1"/></s><s id="x"/></timetable>')).toEqual([{ id: 'x' }])
  })
})

describe('berlinStamp', () => {
  it('writes German time, in winter and in summer', () => {
    expect(berlinStamp(epoch('2026-12-15T10:28:00Z'))).toBe('2612151128')
    expect(berlinStamp(epoch('2026-07-01T22:05:00Z'))).toBe('2607020005')
  })
})

describe('trainNumber', () => {
  it('comes from the trip short name, else from the display name', () => {
    expect(trainNumber('028514', 'RE5 (28514)')).toBe('28514')
    expect(trainNumber('031057', 'S19')).toBe('31057')
    expect(trainNumber(undefined, 'RB48 (17329)')).toBe('17329')
    expect(trainNumber('ICE 557', 'ICE 557')).toBe('557')
    expect(trainNumber(undefined, 'S19')).toBeNull()
    expect(trainNumber('000', null)).toBeNull()
  })
})

describe('evaNumbersNear', () => {
  it('finds the DB station at a stop, with all its EVA numbers', () => {
    expect(evaNumbersNear(KOELN.lat, KOELN.lon)).toEqual(['8000207'])
    expect(evaNumbersNear(ANDERNACH.lat, ANDERNACH.lon)).toEqual(['8000331'])
    expect(evaNumbersNear(DEUTZ.lat, DEUTZ.lon)).toEqual(['8003368', '8073368', '8083368'])
  })

  it('finds nothing away from DB stations', () => {
    expect(evaNumbersNear(50.95, 6.9)).toEqual([])
    expect(evaNumbersNear(Number.NaN, 7)).toEqual([])
  })
})

describe('DbTracks', () => {
  it('fills in the track of a regional train at the station where it arrives', async () => {
    const { api } = fakeApi({ 'plan/8000207/261215/11': PLAN_KOELN_11 })
    const plan = re5Plan()
    const n = await tracks(api).fill(planRequests(plan), 10)
    expect(n).toBe(1)
    const ride = buildJourneyPlan(plan).journeys[0].legs[0]
    expect(ride.kind === 'transit' && ride.to).toMatchObject({ name: 'Köln Hbf', track: '1', trackChanged: false })
    // Andernach has no timetable in the fake: no track, no harm
    expect(ride.kind === 'transit' && ride.from.track).toBeNull()
  })

  it('shows a changed track as a track change', async () => {
    const { api } = fakeApi({ 'plan/8000207/261215/11': PLAN_KOELN_11, 'fchg/8000207': FCHG_KOELN })
    const plan = re5Plan()
    await tracks(api).fill(planRequests(plan), 10)
    const ride = buildJourneyPlan(plan).journeys[0].legs[0]
    expect(ride.kind === 'transit' && ride.to).toMatchObject({ track: '2', trackChanged: true })
  })

  it('leaves tracks from Transitous alone and fills nothing for other trains or times', async () => {
    const { api, calls } = fakeApi({ 'plan/8000207/261215/11': PLAN_KOELN_11 })
    const known = place(KOELN, { scheduledArrival: '2026-12-15T10:28:00Z', track: '4 A-C' })
    const otherTrain = place(KOELN, { scheduledArrival: '2026-12-15T10:28:00Z' })
    const otherTime = place(KOELN, { scheduledArrival: '2026-12-15T10:31:00Z' })
    const plan: UpPlan = {
      itineraries: [
        { startTime: '', endTime: '', transfers: 0, legs: [leg({ from: place(ANDERNACH), to: known })] },
        { startTime: '', endTime: '', transfers: 0, legs: [leg({ from: place(ANDERNACH), to: otherTrain, tripShortName: '028516', displayName: 'RE5 (28516)' })] },
        { startTime: '', endTime: '', transfers: 0, legs: [leg({ from: place(ANDERNACH), to: otherTime })] },
      ],
    }
    expect(await tracks(api).fill(planRequests(plan), 10)).toBe(0)
    expect(known.track).toBe('4 A-C')
    expect(otherTrain.track).toBeUndefined()
    expect(otherTime.track).toBeUndefined()
    expect(calls.filter((c) => c.startsWith('plan/8000207'))).toEqual(['plan/8000207/261215/11'])
  })

  it('also looks in the hour before, for a train listed under its arrival', async () => {
    const { api } = fakeApi({ 'plan/8000207/261215/10': PLAN_KOELN_10 })
    const dep = place(KOELN, { departure: '2026-12-15T10:04:00Z', scheduledDeparture: '2026-12-15T10:04:00Z' })
    const res: UpStopTimes = {
      place: place(KOELN),
      stopTimes: [{ place: dep, mode: 'REGIONAL_RAIL', realTime: true, tripId: 'rb38', displayName: 'RB38 (10264)', tripShortName: '010264' }],
    }
    await tracks(api).fill(boardRequests(res, 'departures'), 4)
    expect(buildStopBoard('x', 'departures', res, NOW).events[0]).toMatchObject({ track: '8', trackChanged: false })
  })

  it('tries the other EVA numbers of a station when the main one lacks the train', async () => {
    const tief = `<timetable><s id="a-1"><tl c="RE" n="10613"/><dp pt="2612151110" pp="12"/></s></timetable>`
    const { api, calls } = fakeApi({ 'plan/8073368/261215/11': tief })
    const dep = place(DEUTZ, { scheduledDeparture: '2026-12-15T10:10:00Z' })
    const res: UpStopTimes = {
      place: place(DEUTZ),
      stopTimes: [{ place: dep, mode: 'REGIONAL_RAIL', realTime: false, tripId: 're8', displayName: 'RE8 (10613)', tripShortName: '010613' }],
    }
    expect(await tracks(api).fill(boardRequests(res, 'departures'), 4)).toBe(1)
    expect(dep.track).toBe('12')
    // found under the second number: the third is not asked
    expect(calls.some((c) => c.includes('8083368'))).toBe(false)
  })

  it('looks at no more stations than allowed', async () => {
    const { api, calls } = fakeApi({})
    await tracks(api).fill(planRequests(re5Plan()), 1)
    expect(new Set(calls.map((c) => c.split('/')[1]))).toEqual(new Set(['8000331']))
  })

  it('skips U-Bahn, buses and stops far in the past or future', async () => {
    const { api, calls } = fakeApi({})
    const at = (iso: string) => place(KOELN, { scheduledDeparture: iso })
    const res: UpStopTimes = {
      place: place(KOELN),
      stopTimes: [
        { place: at('2026-12-15T10:10:00Z'), mode: 'BUS', realTime: false, tripId: 'b', tripShortName: '340042' },
        { place: at('2026-12-15T10:10:00Z'), mode: 'SUBWAY', realTime: false, tripId: 'u', tripShortName: '4711' },
        { place: at('2026-12-15T06:00:00Z'), mode: 'REGIONAL_RAIL', realTime: false, tripId: 'old', tripShortName: '1234' },
        { place: at('2026-12-17T10:00:00Z'), mode: 'REGIONAL_RAIL', realTime: false, tripId: 'far', tripShortName: '1235' },
      ],
    }
    expect(boardRequests(res, 'departures').map((r) => r.number)).toEqual(['1234', '1235'])
    expect(await tracks(api).fill(boardRequests(res, 'departures'), 4)).toBe(0)
    expect(calls).toEqual([])
  })

  it('answers without tracks when the API fails', async () => {
    const api: TimetablesApi = {
      plan: async () => {
        throw new TimetablesError(500, 'down')
      },
      changes: async () => {
        throw new TimetablesError(500, 'down')
      },
    }
    const plan = re5Plan()
    expect(await tracks(api).fill(planRequests(plan), 10)).toBe(0)
  })
})

describe('tripRequests', () => {
  it('asks for the next stops of a run only', () => {
    const stop = (i: number): UpPlace => ({
      name: `S${i}`,
      lat: KOELN.lat,
      lon: KOELN.lon,
      departure: new Date((NOW + (i - 2) * 300) * 1000).toISOString(),
      scheduledDeparture: new Date((NOW + (i - 2) * 300) * 1000).toISOString(),
    })
    const places = Array.from({ length: 10 }, (_, i) => stop(i))
    const run: UpItinerary = {
      legs: [{ mode: 'SUBURBAN', tripId: 's19', displayName: 'S19', tripShortName: '031057', from: places[0], to: places[9], intermediateStops: places.slice(1, 9) }],
    }
    const rs = tripRequests(run, NOW)
    expect(rs.map((r) => r.place.name)).toEqual(['S2', 'S3', 'S4', 'S5', 'S6'])
    expect(rs.every((r) => r.number === '31057' && r.kind === 'dep')).toBe(true)
  })
})

describe('Timetables', () => {
  const auth = { clientId: 'client', apiKey: 'key' }

  it('sends the credentials and reads the plan of an hour', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = []
    const fetcher = (async (url: string, init?: RequestInit) => {
      seen.push({ url, headers: init?.headers as Record<string, string> })
      return new Response(PLAN_KOELN_11, { status: 200 })
    }) as typeof fetch
    const stops = await new Timetables(auth, fetcher).plan('8000207', '261215', '11')
    expect(stops).toHaveLength(3)
    expect(seen[0].url).toBe('https://apis.deutschebahn.com/db-api-marketplace/apis/timetables/v1/plan/8000207/261215/11')
    expect(seen[0].headers).toMatchObject({ 'DB-Client-ID': 'client', 'DB-Api-Key': 'key' })
  })

  it('treats a missing hour as empty and stops calling for a while after 429', async () => {
    let calls = 0
    const status = [404, 429]
    const fetcher = (async () => {
      calls++
      return new Response('', { status: status.shift() ?? 200, headers: { 'retry-after': '30' } })
    }) as unknown as typeof fetch
    const api = new Timetables(auth, fetcher)
    expect(await api.plan('8000207', '261215', '11')).toEqual([])
    await expect(api.changes('8000207')).rejects.toMatchObject({ status: 429 })
    await expect(api.changes('8000207')).rejects.toMatchObject({ status: 429 })
    expect(calls).toBe(2)
  })
})

describe('/api/plan with DB credentials', () => {
  const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext
  const base = { UPSTREAM_BASE: 'https://upstream.test', USER_AGENT: 'test' }

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    resetUpstreamState()
  })

  async function search(env: Partial<Env>, from: string) {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW * 1000)
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        urls.push(url)
        if (url.startsWith('https://upstream.test/api/v6/plan')) return Response.json(re5Plan())
        if (url.endsWith('/plan/8000207/261215/11')) return new Response(PLAN_KOELN_11)
        return new Response('', { status: 404 })
      }),
    )
    const res = await worker.fetch(
      new Request(`https://api.test/api/plan?from=${from}&to=koeln&time=${NOW}`) as Parameters<typeof worker.fetch>[0],
      { ...base, ...env } as Env,
      ctx,
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as ReturnType<typeof buildJourneyPlan>
    const ride = body.journeys[0].legs[0]
    return { to: ride.kind === 'transit' ? ride.to : null, urls }
  }

  it('fills in the arrival track from DB', async () => {
    const { to, urls } = await search({ DB_CLIENT_ID: 'client', DB_API_KEY: 'key' }, 'andernach-1')
    expect(to).toMatchObject({ name: 'Köln Hbf', track: '1' })
    expect(urls.some((u) => u.startsWith('https://apis.deutschebahn.com/'))).toBe(true)
  })

  it('does not call DB without credentials', async () => {
    const { to, urls } = await search({}, 'andernach-2')
    expect(to?.track).toBeNull()
    expect(urls.every((u) => u.startsWith('https://upstream.test/'))).toBe(true)
  })
})
