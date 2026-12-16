import {
  CHECKIN,
  checkinDeadline,
  fixStillHolds,
  judgeFix,
  metersAlong,
  rideDelays,
  verdictOnRoute,
  type CheckinEndReason,
} from "@shared/checkin";
import { prepareSegment, type PreparedSegment } from "@shared/geo";
import type { ModeGroup, TripDetails } from "@shared/types";
import { ref, shallowRef } from "vue";
import { t } from "@/i18n";
import {
  fetchTrip,
  sendCheckin,
  sendCheckinClaim,
  sendCheckout,
  type CheckinAnswer,
  type RideFields,
} from "@/lib/api";
import { serverNow } from "@/lib/clock";
import { deviceId } from "@/lib/device";
import {
  LocationDenied,
  watchLocation,
  type Fix,
  type LocationWatch,
} from "@/lib/location";
import { refreshAccount, signedIn } from "./useAccount";
import { userPosition } from "./useGeolocation";
import { setOwnFix } from "./useGps";
import { toast } from "./useToast";

/*
 * GPS check-in: while riding, the device shares its position as the position
 * of the vehicle. Ends at the alighting stop, after a timeout, when the device
 * leaves the route (only once it has been on it), or whenever the user checks out. One vehicle per device:
 * a new check-in replaces the old one (also across tabs). Signed in, one
 * vehicle per account: a check-in on another device of the account ends this one.
 * Without a usable position (refused, unavailable) the check-in still runs, so
 * the chat on board works; nothing is shared then. Signed in, such a ride
 * still goes into the account's history and statistics, but only shared
 * positions count for its points.
 */

export interface ActiveCheckin {
  tripId: string;
  line: string;
  mode: ModeGroup;
  color: string | null;
  headsign: string | null;
  alightIndex: number;
  alightName: string;
  /** stop the vehicle was at (or had last left) at check-in, for the ride history */
  boardName?: string | null;
  /** its index in the trip's stops: the departure delay of the ride is taken there */
  boardIndex?: number | null;
  /** meters along the route where the position was first shared: the ride's distance counts from there */
  routeStart?: number | null;
  /** a fix has been on the route: from then on, leaving it ends the check-in */
  wasOnRoute?: boolean;
  startedAt: number;
  /** ends on its own at this time (server clock) */
  deadline: number;
}

/** What the check-in is doing right now, for the UI. */
export type CheckinState =
  | "locating"
  | "sharing"
  | "waiting"
  | "off-route"
  | "inaccurate"
  | "no-route"
  | "no-gps";

export const checkin = shallowRef<ActiveCheckin | null>(null);
export const checkinState = ref<CheckinState>("locating");

/** The check-in that ended last on this device, and why: told as a notification while the app is in the background. */
export const checkinEnded = shallowRef<{
  tripId: string;
  startedAt: number;
  line: string;
  stop: string;
  reason: CheckinEndReason;
} | null>(null);

const STATE_KEY: Record<CheckinState, string> = {
  locating: "locating",
  sharing: "sharing",
  waiting: "waiting",
  "off-route": "offRoute",
  inaccurate: "inaccurate",
  "no-route": "noRoute",
  "no-gps": "noGps",
};

export function checkinStateText(state: CheckinState): string {
  return t(`checkin.state.${STATE_KEY[state]}`);
}

const STORAGE_KEY = "livetransit.checkin";
const TRIP_REFRESH_MS = 20_000;
const TICK_MS = 5000;
/** Without a new fix, share the last one again this often (see `tick`). */
const HEARTBEAT_SECONDS = 10;
/** Signed in without a recent report: tell the account this often that this device is still checked in. */
const CLAIM_SECONDS = 15;
/** Location unavailable (not refused): try to start it again this often. */
const RETRY_LOCATION_SECONDS = 60;

let location: LocationWatch | null = null;
let trip: TripDetails | null = null;
let segs: PreparedSegment[] = [];
let offRouteSince: number | null = null;
let lastFix: Fix | null = null;
/** when the device took the last fix it reported (device clock, ms); a renewed fix keeps this */
let measuredAt = 0;
let lastSentAt = 0;
/** when the server last heard of this check-in (report or claim; server clock) */
let lastClaimAt = 0;
let lastLag = 0;
/** meters along the route of the last shared fix */
let lastAlong: number | null = null;
/** the location permission was refused: no new attempts during this check-in */
let locationDenied = false;
/** when the location watch was last started (server clock) */
let locationTriedAt = 0;
/** the hint that this check-in runs without GPS was shown */
let noGpsHinted = false;
let refreshTimer: ReturnType<typeof setInterval> | undefined;
let tickTimer: ReturnType<typeof setInterval> | undefined;
/** bumped on every start/stop, so late async results of an old check-in are ignored */
let generation = 0;

const ageOf = (fix: Fix) => Math.max(0, (Date.now() - fix.timestamp) / 1000);

export function isCheckedIn(tripId: string): boolean {
  return checkin.value?.tripId === tripId;
}

/** Starts sharing the position on `details` from `boardIndex` until `alightIndex`. Replaces any running check-in. */
export async function startCheckin(
  details: TripDetails,
  alightIndex: number,
  boardIndex: number | null = null,
): Promise<void> {
  const alight = details.stops[alightIndex];
  if (!alight) return;
  if (checkin.value) await endCheckin("replaced");
  const now = serverNow();
  const c: ActiveCheckin = {
    tripId: details.id,
    line: details.line,
    mode: details.mode,
    color: details.color,
    headsign: details.headsign,
    alightIndex,
    alightName: alight.name,
    boardName:
      boardIndex === null ? null : (details.stops[boardIndex]?.name ?? null),
    boardIndex,
    routeStart: null,
    startedAt: now,
    deadline: checkinDeadline(details, alightIndex, now),
  };
  setTrip(details);
  save(c);
  checkin.value = c;
  await run();
}

/**
 * Gets off the vehicle you are checked in to at its stop `alightIndex` instead (e.g. where the
 * journey leaves it); `details` is its trip. The check-in goes on as it is, only its end moves.
 */
export function moveCheckinAlight(details: TripDetails, alightIndex: number) {
  const c = checkin.value;
  const alight = details.stops[alightIndex];
  if (!c || c.tripId !== details.id || !alight || c.alightIndex === alightIndex)
    return;
  const next: ActiveCheckin = {
    ...c,
    alightIndex,
    alightName: alight.name,
    deadline: checkinDeadline(details, alightIndex, c.startedAt, lastLag),
  };
  setTrip(details);
  save(next);
  checkin.value = next;
  if (lastFix) evaluate(lastFix);
}

/** Ends the check-in; the shared position disappears for everybody at once. */
export async function endCheckin(
  reason: CheckinEndReason = "user",
): Promise<void> {
  const c = checkin.value;
  if (!c) return;
  stopLocal();
  save(null);
  checkinEnded.value = {
    tripId: c.tripId,
    startedAt: c.startedAt,
    line: c.line,
    stop: c.alightName,
    reason,
  };
  void sendCheckout(c.tripId, deviceId()).catch(() => undefined);
  const message: Record<CheckinEndReason, string | null> = {
    arrived: t("checkin.end.arrived", { stop: c.alightName }),
    timeout: t("checkin.end.timeout"),
    "off-route": t("checkin.end.offRoute"),
    user: t("checkin.end.user"),
    replaced: null,
    elsewhere: t("checkin.end.elsewhere"),
  };
  const text = message[reason];
  if (text) toast(text, 4500);
  // the ride and its points show up in the profile
  setTimeout(() => void refreshAccount(), 1500);
}

/** Picks up a check-in that was running before the app reloaded. */
export function resumeCheckin() {
  const c = load();
  if (!c || checkin.value) return;
  if (serverNow() >= c.deadline) {
    save(null);
    return;
  }
  checkin.value = c;
  void run();
  toast(t("checkin.resumed", { line: c.line }));
}

async function run() {
  const gen = ++generation;
  checkinState.value = "locating";
  offRouteSince = null;
  lastFix = null;
  lastSentAt = 0;
  lastClaimAt = 0;
  lastAlong = null;
  locationDenied = false;
  noGpsHinted = false;
  refreshTimer = setInterval(() => void refreshTrip(), TRIP_REFRESH_MS);
  tickTimer = setInterval(tick, TICK_MS);
  if (!trip) void refreshTrip();
  void claim();
  await startLocation(gen);
}

async function startLocation(gen: number) {
  locationTriedAt = serverNow();
  try {
    const w = await watchLocation(onFix, onLocationError);
    if (gen !== generation || location) return void w.stop();
    location = w;
  } catch (e) {
    if (gen !== generation) return;
    if (e instanceof LocationDenied) locationDenied = true;
    noGps();
  }
}

/** No usable position: the check-in (and the chat) goes on, but nothing is shared and no points are counted (the ride is). */
function noGps() {
  lastFix = null;
  checkinState.value = "no-gps";
  setOwnFix(null, null);
  if (!noGpsHinted) {
    noGpsHinted = true;
    toast(t("checkin.noGpsHint"), 5000);
  }
}

/** Stops everything on this device without telling the server (another tab took over, or the end path does that). */
function stopLocal() {
  generation++;
  void location?.stop();
  location = null;
  clearInterval(refreshTimer);
  clearInterval(tickTimer);
  trip = null;
  segs = [];
  lastFix = null;
  checkin.value = null;
  setOwnFix(null, null);
}

function setTrip(details: TripDetails) {
  trip = details;
  segs = details.segments.map((s) => prepareSegment(s, details.precision));
}

async function refreshTrip() {
  const c = checkin.value;
  if (!c) return;
  const gen = generation;
  try {
    const details = await fetchTrip(c.tripId);
    if (gen !== generation) return;
    setTrip(details);
    const deadline = checkinDeadline(
      details,
      c.alightIndex,
      c.startedAt,
      lastLag,
    );
    if (deadline !== c.deadline) {
      checkin.value = { ...c, deadline };
      save(checkin.value);
    }
    if (lastFix) evaluate(lastFix);
  } catch {
    // keep the shape we have; try again with the next refresh
  }
}

function onFix(fix: Fix) {
  lastFix = fix;
  measuredAt = fix.timestamp;
  userPosition.value = { lat: fix.lat, lon: fix.lon, accuracy: fix.accuracy };
  evaluate(fix);
}

function onLocationError(e: Error) {
  if (e instanceof LocationDenied) {
    locationDenied = true;
    void location?.stop();
    location = null;
    noGps();
    return;
  }
  // timeouts and the like: keep waiting for the next fix, meanwhile without GPS
  if (checkinState.value === "locating") noGps();
}

function evaluate(fix: Fix) {
  let c = checkin.value;
  if (!c) return;
  if (!trip) {
    checkinState.value = "no-route";
    return;
  }
  const t = serverNow() - ageOf(fix);
  const v = judgeFix({
    segs,
    stops: trip.stops,
    alightIndex: c.alightIndex,
    fix,
    t,
    offRouteSince,
    wasOnRoute: !!c.wasOnRoute,
  });
  offRouteSince = v.offRouteSince;
  if (!c.wasOnRoute && verdictOnRoute(v)) {
    c = { ...c, wasOnRoute: true };
    checkin.value = c;
    save(c);
  }
  if (v.kind === "end") {
    void endCheckin(v.reason);
    return;
  }
  if (v.kind === "hold") {
    checkinState.value = v.reason;
    // what is not shared must not move the vehicle on this device either
    setOwnFix(null, null);
    return;
  }
  checkinState.value = "sharing";
  lastLag = v.match.lag;
  lastAlong = metersAlong(segs, v.match);
  if (c.routeStart == null) {
    c = { ...c, routeStart: lastAlong };
    checkin.value = c;
    save(c);
  }
  setOwnFix(
    { trip: c.tripId, line: c.line, mode: c.mode, color: c.color },
    { lat: fix.lat, lon: fix.lon, acc: fix.accuracy, time: t },
  );
  if (serverNow() - lastSentAt >= CHECKIN.reportEverySeconds)
    void report(c, fix);
}

async function report(c: ActiveCheckin, fix: Fix) {
  const age = ageOf(fix);
  if (age > CHECKIN.maxFixAgeSeconds) return;
  lastSentAt = serverNow();
  const gen = generation;
  try {
    const answer = await sendCheckin({
      trip: c.tripId,
      device: deviceId(),
      line: c.line,
      mode: c.mode,
      color: c.color,
      lat: fix.lat,
      lon: fix.lon,
      acc: fix.accuracy,
      age: Math.round(age * 10) / 10,
      started: c.startedAt,
      // the ride history of a signed-in account; anonymous reports carry only what the map needs
      ...(signedIn.value ? rideFields(c) : {}),
    });
    heard(answer, gen);
  } catch {
    // offline for a moment (tunnel): the next fix tries again
  }
}

/** What a signed-in report tells the account about the ride (never the position). */
function rideFields(c: ActiveCheckin): RideFields {
  const delays = trip
    ? rideDelays(trip, c.boardIndex ?? null, c.alightIndex)
    : { depDelay: null, arrDelay: null };
  const meters =
    c.routeStart != null && lastAlong !== null
      ? Math.max(0, Math.round(lastAlong - c.routeStart))
      : null;
  return {
    headsign: c.headsign,
    from: c.boardName ?? null,
    to: c.alightName,
    ...delays,
    meters,
  };
}

/**
 * Signed in, one check-in per account: tells the account that this device is
 * checked in, also while it shares no position (reports do this as well).
 * The ride's details go along, so a ride without GPS counts for the history.
 */
async function claim() {
  const c = checkin.value;
  if (!c || !signedIn.value) return;
  lastClaimAt = serverNow();
  const gen = generation;
  try {
    heard(
      await sendCheckinClaim(c.tripId, deviceId(), c.startedAt, {
        line: c.line,
        mode: c.mode,
        color: c.color,
        ...rideFields(c),
      }),
      gen,
    );
  } catch {
    // offline for a moment: the next tick tries again
  }
}

/** The server's answer to a report or claim: a check-in on another device of the account ends this one. */
function heard(answer: CheckinAnswer, gen: number) {
  lastClaimAt = serverNow();
  if (answer.elsewhere && gen === generation) void endCheckin("elsewhere");
}

function tick() {
  const c = checkin.value;
  if (!c) return;
  if (serverNow() >= c.deadline) {
    void endCheckin("timeout");
    return;
  }
  if (signedIn.value && serverNow() - lastClaimAt >= CLAIM_SECONDS)
    void claim();
  if (
    !location &&
    !locationDenied &&
    serverNow() - locationTriedAt >= RETRY_LOCATION_SECONDS
  )
    void startLocation(generation);
  if (
    !lastFix ||
    checkinState.value !== "sharing" ||
    serverNow() - lastSentAt < HEARTBEAT_SECONDS
  )
    return;
  // browsers only report a new fix when the position changes: while the vehicle stands, the last
  // one is still true and is shared with the current time, so the vehicle does not drop back to its estimate
  if (fixStillHolds(lastFix.speed, (Date.now() - measuredAt) / 1000)) {
    lastFix = { ...lastFix, timestamp: Date.now() };
    evaluate(lastFix);
    return;
  }
  // moving without a new fix (tunnel): resend in case the last report got lost; once it is
  // too old, it is not sent any more and the vehicle drops back to its estimated position
  void report(c, lastFix);
}

function save(c: ActiveCheckin | null) {
  try {
    if (c) localStorage.setItem(STORAGE_KEY, JSON.stringify(c));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode */
  }
}

function load(): ActiveCheckin | null {
  try {
    const c = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null",
    ) as ActiveCheckin | null;
    return c && typeof c.tripId === "string" && typeof c.deadline === "number"
      ? c
      : null;
  } catch {
    return null;
  }
}

// one vehicle per device: a check-in started or ended in another tab ends this one
window.addEventListener("storage", (e) => {
  if (e.key !== STORAGE_KEY) return;
  const other = load();
  const mine = checkin.value;
  if (
    mine &&
    (!other ||
      other.tripId !== mine.tripId ||
      other.startedAt !== mine.startedAt)
  )
    stopLocal();
});
