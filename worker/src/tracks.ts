import { CACHE_VERSION, cached, type CacheSource, type Waiter } from './cache'
import { DbTracks, tripRequests, type TrackRequest } from './dbTracks'
import { OpenBoards, openBoardsAuth } from './openBoards'
import { buildTripDetails } from './trip'
import { Upstream, UpstreamError } from './upstream'

/* ---- tracks and live times from DB (see dbTracks.ts) ---- */

/** Stop places one response may look up at most (each costs calls to the DB API). */
export const BOARD_DB_STATIONS = 4
export const PLAN_DB_STATIONS = 10
const TRIP_DB_STATIONS = 8

const nowSeconds = () => Math.floor(Date.now() / 1000)

/** null without the DB credentials: then there are only the tracks and times Transitous has. */
function dbTracks(env: Env, ctx: Waiter): DbTracks | null {
  const auth = openBoardsAuth(env)
  if (!auth) return null
  return new DbTracks(new OpenBoards(auth), async (key, ttl, produce) => (await cached(`v${CACHE_VERSION}:${key}`, ttl, ctx, produce, 60)).body)
}

/** Fills in missing tracks and DB's live times; the response goes out without them when DB fails. */
export async function fillTracks(env: Env, ctx: Waiter, requests: () => TrackRequest[], maxStations: number): Promise<void> {
  const tracks = dbTracks(env, ctx)
  if (!tracks) return
  try {
    await tracks.fill(requests(), maxStations)
  } catch (e) {
    console.error('db tracks', e)
  }
}

/**
 * One trip with all its stops (TripDetails as JSON), cached per 15-second
 * bucket: for GET /api/trip and for the notifications (JourneyWatch), so both
 * share one upstream call. `fresh` (asked for by pulling to refresh): loaded
 * anew, also within the bucket; the boards of DB keep their own cache.
 */
export async function tripBody(id: string, env: Env, ctx: Waiter, fresh = false): Promise<{ body: string; source: CacheSource }> {
  const bucket = nowSeconds() - (nowSeconds() % 15)
  return cached(`v${CACHE_VERSION}:trip:${id}@${bucket}`, 30, ctx, async () => {
    const run = await new Upstream(env).trip(id)
    await fillTracks(env, ctx, () => tripRequests(run, nowSeconds()), TRIP_DB_STATIONS)
    const details = buildTripDetails(id, run)
    if (!details) throw new UpstreamError(404, 'trip has no transit leg')
    return JSON.stringify(details)
  }, 10, { refresh: fresh })
}
