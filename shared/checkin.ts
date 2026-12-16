/**
 * GPS check-in: people on board share their position, and that position
 * replaces the timetable-interpolated one for everybody looking at the vehicle.
 * Pure logic, shared by the app (judging own fixes, placing vehicles) and tests.
 */
import {
  distance,
  positionAt,
  type PreparedSegment,
  type VehiclePosition,
} from "./geo";
import type { LonLat } from "./polyline";
import { matchToRoute, type RouteMatch } from "./route";
import type { GpsFix, TripDetails, TripStop } from "./types";

export const CHECKIN = {
  /** fixes less accurate than this (meters) are neither shared nor judged */
  maxAccuracy: 100,
  /** farther from the route than this (plus the fix accuracy, capped) counts as off the route */
  offRouteMeters: 200,
  /** off the route (or hopelessly behind) for this long ends the check-in */
  offRouteGraceSeconds: 90,
  /** further ahead of the timetable than this: not on board yet, e.g. waiting on the platform */
  aheadSeconds: 180,
  /** further behind than this: not on this vehicle any more */
  behindSeconds: 20 * 60,
  /** this close to the alighting stop counts as arrived */
  arriveMeters: 150,
  /** the check-in ends at the latest this long after the vehicle is due at the alighting stop */
  afterArrivalSeconds: 20 * 60,
  /** and never runs longer than this */
  maxSeconds: 12 * 3600,
  /** at most one report per this many seconds */
  reportEverySeconds: 5,
  /** fixes older than this are not reported */
  maxFixAgeSeconds: 30,
  /** at most this fast (m/s, as measured by the device) counts as standing still */
  standSpeed: 1.5,
  /** while standing still without a new fix, the last one stands in for new ones at most this long */
  standMaxSeconds: 5 * 60,
} as const;

/** Shared fixes older than this no longer replace the timetable position. */
export const GPS_MAX_AGE = 60;
/** Fixes farther from the known route than this cannot be placed on it; the raw position is shown. */
const GPS_MATCH_METERS = 150;
/**
 * A fix that only reaches the very start or end of the known stretch lies
 * beyond it (map tiles only cover a few minutes of each run) unless it is this close.
 */
const GPS_OPEN_END_METERS = 30;

/** `replaced`: a new check-in on this device; `elsewhere`: one on another device of the same account */
export type CheckinEndReason =
  | "arrived"
  | "timeout"
  | "off-route"
  | "user"
  | "replaced"
  | "elsewhere";

export type FixVerdict =
  | { kind: "share"; match: RouteMatch; offRouteSince: null }
  | {
      kind: "hold";
      reason: "inaccurate" | "no-route" | "waiting" | "off-route";
      match: RouteMatch | null;
      offRouteSince: number | null;
    }
  | {
      kind: "end";
      reason: "arrived" | "off-route";
      match: RouteMatch | null;
      offRouteSince: number | null;
    };

export interface FixInput {
  segs: readonly PreparedSegment[];
  stops: readonly TripStop[];
  alightIndex: number;
  fix: { lat: number; lon: number; accuracy: number };
  /** server time of the fix */
  t: number;
  /** since when the fixes have been off the route, null = on it */
  offRouteSince: number | null;
  /**
   * Whether a fix of this check-in has been on the route before (shared, or
   * waiting for the vehicle). Only then does leaving it end the check-in:
   * checked in before reaching the route, the device waits for it until the deadline.
   */
  wasOnRoute: boolean;
}

/** Whether a verdict puts the device on the route (see `FixInput.wasOnRoute`). */
export function verdictOnRoute(v: FixVerdict): boolean {
  return v.kind === "share" || (v.kind === "hold" && v.reason === "waiting");
}

/** Decides what to do with one fix of a checked-in device. */
export function judgeFix({
  segs,
  stops,
  alightIndex,
  fix,
  t,
  offRouteSince,
  wasOnRoute,
}: FixInput): FixVerdict {
  if (fix.accuracy > CHECKIN.maxAccuracy)
    return { kind: "hold", reason: "inaccurate", match: null, offRouteSince };
  const p: LonLat = [fix.lon, fix.lat];
  const match = matchToRoute(segs, p, t);
  if (!match)
    return { kind: "hold", reason: "no-route", match: null, offRouteSince };

  const alight = stops[alightIndex];
  const nearAlight =
    alight &&
    distance(p, [alight.lon, alight.lat]) <=
      CHECKIN.arriveMeters + Math.min(fix.accuracy, 50);
  const onRoute =
    match.distance <= CHECKIN.offRouteMeters + Math.min(fix.accuracy, 100);
  // segments[i] starts at stops[i]: a match on the alighting stop's own hop or later is past it
  if (nearAlight || (onRoute && match.segment >= alightIndex))
    return { kind: "end", reason: "arrived", match, offRouteSince };

  if (!onRoute || match.lag > CHECKIN.behindSeconds) {
    // never on the route: nothing to have left yet
    if (!wasOnRoute)
      return { kind: "hold", reason: "off-route", match, offRouteSince: null };
    const since = offRouteSince ?? t;
    if (t - since >= CHECKIN.offRouteGraceSeconds)
      return { kind: "end", reason: "off-route", match, offRouteSince: since };
    return { kind: "hold", reason: "off-route", match, offRouteSince: since };
  }
  if (match.lag < -CHECKIN.aheadSeconds)
    return { kind: "hold", reason: "waiting", match, offRouteSince: null };
  return { kind: "share", match, offRouteSince: null };
}

/**
 * Whether the last fix still holds when the device has not reported a new one.
 * Browsers only report a new fix when the position changes: standing still (at
 * a stop, a signal), the last position stays true for a while and is shared
 * again with the current time. After moving, no new fix means no signal (a
 * tunnel): the fix ages out and the vehicle drops back to its estimated position.
 * `speed`: m/s as measured with the fix, null (iOS: -1) when unknown;
 * `age`: seconds since the device took it.
 */
export function fixStillHolds(speed: number | null, age: number): boolean {
  return (
    speed !== null &&
    speed >= 0 &&
    speed <= CHECKIN.standSpeed &&
    age <= CHECKIN.standMaxSeconds
  );
}

const arrivalAt = (s: TripStop) =>
  s.arr ?? s.scheduledArr ?? s.dep ?? s.scheduledDep;

/**
 * When the check-in ends at the latest: some time after the vehicle is due at
 * the alighting stop, later if the GPS shows it running behind.
 */
export function checkinDeadline(
  trip: TripDetails,
  alightIndex: number,
  startedAt: number,
  lag = 0,
): number {
  const hardLimit = startedAt + CHECKIN.maxSeconds;
  const arrival = trip.stops[alightIndex] && arrivalAt(trip.stops[alightIndex]);
  if (arrival == null) return hardLimit;
  return Math.min(
    hardLimit,
    Math.max(startedAt, arrival) +
      CHECKIN.afterArrivalSeconds +
      Math.max(0, lag),
  );
}

const delayOf = (actual: number | null, scheduled: number | null) =>
  actual != null && scheduled != null ? Math.round(actual - scheduled) : null;

/**
 * Delays of a ride as the realtime data of its trip says right now: leaving the
 * boarding stop and reaching the alighting stop. Without realtime data the
 * times are the timetable's, so nothing is known (null), not "on time".
 */
export function rideDelays(
  trip: TripDetails,
  boardIndex: number | null,
  alightIndex: number,
): { depDelay: number | null; arrDelay: number | null } {
  if (!trip.realtime) return { depDelay: null, arrDelay: null };
  const board = boardIndex === null ? undefined : trip.stops[boardIndex];
  const alight = trip.stops[alightIndex];
  return {
    depDelay:
      board && !board.cancelled ? delayOf(board.dep, board.scheduledDep) : null,
    arrDelay:
      alight && !alight.cancelled
        ? delayOf(alight.arr, alight.scheduledArr)
        : null,
  };
}

/** Meters from the start of the route to the point `match` found on it. */
export function metersAlong(
  segs: readonly PreparedSegment[],
  match: Pick<RouteMatch, "segment" | "along">,
): number {
  let meters = match.along;
  for (let i = 0; i < match.segment && i < segs.length; i++)
    meters += segs[i].length;
  return meters;
}

/**
 * First stop that can be picked as alighting stop, given the vehicle's progress
 * (index of the stop it is at or heading to). Never the first stop of the run.
 */
export function firstAlightIndex(progress: {
  index: number;
  atStop: boolean;
}): number {
  return Math.max(1, progress.atStop ? progress.index + 1 : progress.index);
}

/** How the shared fixes of a vehicle place it on its route. */
export interface GpsPlacement {
  /**
   * Seconds the vehicle runs behind the segments' times (median over all
   * fixes that lie on the route); null when none could be placed on it.
   */
  lag: number | null;
  /** newest fix, shown as-is when it cannot be placed on the route */
  raw: GpsFix;
  /** number of fixes (one per person on board) */
  count: number;
}

/** Fresh fixes of a vehicle placed on its route; null when there are none. */
export function placeGps(
  segs: readonly PreparedSegment[],
  fixes: readonly GpsFix[],
  now: number,
): GpsPlacement | null {
  const fresh = fixes.filter((f) => now - f.time <= GPS_MAX_AGE);
  if (fresh.length === 0) return null;
  const raw = fresh.reduce((a, b) => (b.time > a.time ? b : a));
  const lags: number[] = [];
  for (const f of fresh) {
    const m = matchToRoute(segs, [f.lon, f.lat], f.time);
    if (!m || m.distance > GPS_MATCH_METERS + Math.min(f.acc, 100)) continue;
    const last = segs.length - 1;
    const atOpenEnd =
      (m.segment === 0 && m.along <= 1) ||
      (m.segment === last && m.along >= segs[last].length - 1);
    if (atOpenEnd && m.distance > GPS_OPEN_END_METERS + Math.min(f.acc, 50))
      continue;
    lags.push(m.lag);
  }
  return { lag: lags.length ? median(lags) : null, raw, count: fresh.length };
}

/**
 * Position of a vehicle at `now` based on its GPS placement: moved along its
 * route as if the timetable were shifted by the lag, so it keeps moving smoothly
 * between fixes. Falls back to the newest raw fix when the known route does not
 * cover where the vehicle really is.
 */
export function gpsPositionAt(
  segs: readonly PreparedSegment[],
  g: GpsPlacement,
  now: number,
): VehiclePosition {
  if (g.lag !== null && segs.length) {
    // past the known stretch (a tile only covers a few minutes): the raw fix is closer to the truth
    const t = now - g.lag;
    const p =
      t <= segs[segs.length - 1].arr
        ? positionAt(segs as PreparedSegment[], t)
        : null;
    if (p) return p;
  }
  return {
    pos: [g.raw.lon, g.raw.lat],
    bearing: 0,
    moving: false,
    segment: 0,
    speed: null,
  };
}

/**
 * The checked-in vehicle counts as drawn on the own position this close to it
 * (plus the fix accuracy, capped). Generous enough for the gap between two fixes
 * of a fast train and for the snap onto the track.
 */
const OWN_DOT_COVER_METERS = 50;
/** once hidden, the dot only comes back this much farther out, so GPS jitter does not make it blink */
const OWN_DOT_RELEASE = 1.5;

/**
 * Whether the own position dot is redundant because the checked-in vehicle is
 * drawn right on it. `hidden`: the dot is hidden right now.
 */
export function ownDotCovered(
  vehicle: LonLat | null,
  fix: { lat: number; lon: number; accuracy: number } | null,
  hidden: boolean,
): boolean {
  if (!vehicle || !fix) return false;
  const limit =
    (OWN_DOT_COVER_METERS + Math.min(fix.accuracy, 50)) *
    (hidden ? OWN_DOT_RELEASE : 1);
  return distance(vehicle, [fix.lon, fix.lat]) <= limit;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
