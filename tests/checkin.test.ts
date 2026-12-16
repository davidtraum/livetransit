import { describe, expect, it } from "vitest";
import {
  CHECKIN,
  checkinDeadline,
  firstAlightIndex,
  fixStillHolds,
  gpsPositionAt,
  judgeFix,
  metersAlong,
  ownDotCovered,
  placeGps,
  rideDelays,
  verdictOnRoute,
} from "../shared/checkin";
import { distance, prepareSegment } from "../shared/geo";
import { encodePolyline, type LonLat } from "../shared/polyline";
import { matchToRoute } from "../shared/route";
import type {
  CheckinReport,
  TripDetails,
  TripStop,
  VehicleSegment,
} from "../shared/types";
import {
  CheckinHolder,
  CheckinStore,
  HOLDER_STALE_SECONDS,
  parseClaim,
  parseEnd,
  parseReport,
  parseStarted,
} from "../worker/src/checkins";
import worker from "../worker/src/index";

// a line running east along 50°N: A -(100 s)- B, one minute stop, B -(100 s)- C, then C -(100 s)- D
const A: LonLat = [8.0, 50.0];
const B: LonLat = [8.02, 50.0];
const C: LonLat = [8.04, 50.0];
const D: LonLat = [8.06, 50.0];
const HOP = distance(A, B); // ~1430 m

function seg(
  from: LonLat,
  to: LonLat,
  dep: number,
  arr: number,
  names: [string, string],
): VehicleSegment {
  return {
    dep,
    arr,
    from: names[0],
    to: names[1],
    poly: encodePolyline([from, to]),
  };
}

const rawSegments = [
  seg(A, B, 1000, 1100, ["A", "B"]),
  seg(B, C, 1160, 1260, ["B", "C"]),
  seg(C, D, 1260, 1360, ["C", "D"]),
];
const segs = rawSegments.map((s) => prepareSegment(s, 5));

const stop = (
  name: string,
  p: LonLat,
  arr: number | null,
  dep: number | null,
): TripStop => ({
  id: name,
  name,
  lat: p[1],
  lon: p[0],
  arr,
  dep,
  scheduledArr: arr,
  scheduledDep: dep,
  track: null,
  cancelled: false,
});
const stops = [
  stop("A", A, null, 1000),
  stop("B", B, 1100, 1160),
  stop("C", C, 1260, 1260),
  stop("D", D, 1360, null),
];
const trip: TripDetails = {
  id: "trip-1",
  line: "S6",
  mode: "suburban",
  color: null,
  textColor: null,
  headsign: "D",
  operator: null,
  realtime: true,
  cancelled: false,
  stops,
  segments: rawSegments,
  precision: 5,
  generatedAt: 0,
};

/** Point `meters` east of `p`, optionally shifted north. */
function east(p: LonLat, meters: number, north = 0): LonLat {
  const k = 111_195;
  return [
    p[0] + meters / (k * Math.cos((p[1] * Math.PI) / 180)),
    p[1] + north / k,
  ];
}

describe("matchToRoute", () => {
  it("finds no lag when the fix is where the timetable expects the vehicle", () => {
    const m = matchToRoute(segs, east(A, HOP / 2), 1050)!;
    expect(m.segment).toBe(0);
    expect(m.distance).toBeLessThan(1);
    expect(m.lag).toBeCloseTo(0, 0);
  });

  it("measures how far behind the vehicle is", () => {
    expect(matchToRoute(segs, east(A, HOP / 2), 1110)!.lag).toBeCloseTo(60, 0);
    expect(matchToRoute(segs, east(A, HOP / 2), 1020)!.lag).toBeCloseTo(-30, 0);
  });

  it("treats a vehicle standing at a stop during its dwell time as on time", () => {
    const m = matchToRoute(segs, B, 1130)!;
    expect(m.lag).toBe(0);
    // standing there after the departure time: late
    expect(matchToRoute(segs, B, 1200)!.lag).toBeCloseTo(40, 0);
  });

  it("reports the distance to the route", () => {
    const m = matchToRoute(segs, east(B, 300, 250), 1180)!;
    expect(m.distance).toBeGreaterThan(240);
    expect(m.distance).toBeLessThan(260);
  });

  it("picks the pass that fits the timetable on a route that comes back the same way", () => {
    const outAndBack = [
      seg(A, B, 1000, 1100, ["A", "B"]),
      seg(B, A, 1200, 1300, ["B", "A"]),
    ].map((s) => prepareSegment(s, 5));
    const p = east(A, HOP / 4); // passed at 1025 (out) and 1275 (back)
    expect(matchToRoute(outAndBack, p, 1030)!.segment).toBe(0);
    expect(matchToRoute(outAndBack, p, 1270)!.segment).toBe(1);
  });
});

describe("judgeFix", () => {
  const judge = (
    p: LonLat,
    t: number,
    opts: {
      accuracy?: number;
      alightIndex?: number;
      offRouteSince?: number | null;
      wasOnRoute?: boolean;
    } = {},
  ) =>
    judgeFix({
      segs,
      stops,
      alightIndex: opts.alightIndex ?? 3,
      fix: { lat: p[1], lon: p[0], accuracy: opts.accuracy ?? 10 },
      t,
      offRouteSince: opts.offRouteSince ?? null,
      wasOnRoute: opts.wasOnRoute ?? true,
    });

  it("shares a fix on the route", () => {
    expect(judge(east(A, HOP / 2), 1050).kind).toBe("share");
  });

  it("ignores inaccurate fixes", () => {
    const v = judge(east(A, HOP / 2), 1050, { accuracy: 500 });
    expect(v).toMatchObject({ kind: "hold", reason: "inaccurate" });
  });

  it("waits while the person is still ahead of the vehicle (on the platform)", () => {
    const v = judge(B, 1100 - CHECKIN.aheadSeconds - 60);
    expect(v).toMatchObject({ kind: "hold", reason: "waiting" });
  });

  it("ends after being off the route for the grace period", () => {
    const off = east(B, 300, 800);
    const first = judge(off, 1180);
    expect(first).toMatchObject({
      kind: "hold",
      reason: "off-route",
      offRouteSince: 1180,
    });
    expect(judge(off, 1200, { offRouteSince: 1180 }).kind).toBe("hold");
    expect(
      judge(off, 1180 + CHECKIN.offRouteGraceSeconds, { offRouteSince: 1180 }),
    ).toMatchObject({ kind: "end", reason: "off-route" });
  });

  it("never ends for being off the route when it was never on it", () => {
    const off = east(B, 300, 800);
    expect(judge(off, 1180, { wasOnRoute: false })).toMatchObject({
      kind: "hold",
      reason: "off-route",
      offRouteSince: null,
    });
    expect(
      judge(off, 1180 + 10 * CHECKIN.offRouteGraceSeconds, {
        offRouteSince: 1180,
        wasOnRoute: false,
      }),
    ).toMatchObject({
      kind: "hold",
      reason: "off-route",
    });
    // still arrives at the alighting stop
    expect(
      judge(east(C, -100), 1255, { alightIndex: 2, wasOnRoute: false }),
    ).toMatchObject({ kind: "end", reason: "arrived" });
  });

  it("counts sharing and waiting as having been on the route", () => {
    expect(verdictOnRoute(judge(east(A, HOP / 2), 1050))).toBe(true);
    expect(verdictOnRoute(judge(B, 1100 - CHECKIN.aheadSeconds - 60))).toBe(
      true,
    );
    expect(verdictOnRoute(judge(east(B, 300, 800), 1180))).toBe(false);
  });

  it("back on the route resets the off-route clock", () => {
    expect(judge(east(B, 300), 1180, { offRouteSince: 1100 })).toMatchObject({
      kind: "share",
      offRouteSince: null,
    });
  });

  it("counts staying far behind the vehicle as having left it", () => {
    const v = judge(east(A, HOP / 2), 1050 + CHECKIN.behindSeconds + 60);
    expect(v).toMatchObject({ kind: "hold", reason: "off-route" });
  });

  it("ends at the alighting stop", () => {
    expect(judge(east(C, -100), 1255, { alightIndex: 2 })).toMatchObject({
      kind: "end",
      reason: "arrived",
    });
    // already past it
    expect(judge(east(C, 700), 1310, { alightIndex: 2 })).toMatchObject({
      kind: "end",
      reason: "arrived",
    });
    // still on the way
    expect(judge(east(B, 500), 1195, { alightIndex: 2 }).kind).toBe("share");
  });
});

describe("check-in timing", () => {
  it("ends some time after the vehicle is due at the alighting stop", () => {
    expect(checkinDeadline(trip, 2, 900)).toBe(
      1260 + CHECKIN.afterArrivalSeconds,
    );
    // later when the GPS shows the vehicle running behind
    expect(checkinDeadline(trip, 2, 900, 300)).toBe(
      1260 + CHECKIN.afterArrivalSeconds + 300,
    );
    // never longer than the hard limit
    expect(checkinDeadline(trip, 2, 900, 100_000)).toBe(
      900 + CHECKIN.maxSeconds,
    );
  });

  it("keeps sharing the last fix while standing still, not after moving", () => {
    // standing at a stop: the last fix still holds, a while
    expect(fixStillHolds(0, 15)).toBe(true);
    expect(fixStillHolds(CHECKIN.standSpeed, CHECKIN.standMaxSeconds)).toBe(
      true,
    );
    expect(fixStillHolds(0, CHECKIN.standMaxSeconds + 1)).toBe(false);
    // moving and then no fix any more: no signal (tunnel), the fix ages out
    expect(fixStillHolds(15, 15)).toBe(false);
    // speed unknown (iOS: -1): could be moving
    expect(fixStillHolds(null, 15)).toBe(false);
    expect(fixStillHolds(-1, 15)).toBe(false);
  });

  it("offers only stops ahead of the vehicle as alighting stop", () => {
    expect(firstAlightIndex({ index: 0, atStop: false })).toBe(1);
    expect(firstAlightIndex({ index: 1, atStop: true })).toBe(2);
    expect(firstAlightIndex({ index: 2, atStop: false })).toBe(2);
  });
});

describe("what a ride tells the account", () => {
  it("takes the delays at the boarding and alighting stop from the realtime data", () => {
    const late = (s: TripStop, by: number): TripStop => ({
      ...s,
      arr: s.arr === null ? null : s.arr + by,
      dep: s.dep === null ? null : s.dep + by,
    });
    const running = {
      ...trip,
      stops: [
        stops[0],
        late(stops[1], 90),
        late(stops[2], 240),
        late(stops[3], 300),
      ],
    };
    expect(rideDelays(running, 1, 3)).toEqual({ depDelay: 90, arrDelay: 300 });
    expect(rideDelays(running, null, 2)).toEqual({
      depDelay: null,
      arrDelay: 240,
    });
    expect(rideDelays(trip, 0, 3)).toEqual({ depDelay: 0, arrDelay: 0 });
  });

  it("knows no delay without realtime data, or for a cancelled stop", () => {
    expect(rideDelays({ ...trip, realtime: false }, 0, 3)).toEqual({
      depDelay: null,
      arrDelay: null,
    });
    const cancelled = {
      ...trip,
      stops: [...stops.slice(0, 3), { ...stops[3], cancelled: true }],
    };
    expect(rideDelays(cancelled, 0, 3)).toEqual({
      depDelay: 0,
      arrDelay: null,
    });
  });

  it("measures the distance along the route", () => {
    expect(metersAlong(segs, { segment: 0, along: 100 })).toBe(100);
    expect(metersAlong(segs, { segment: 2, along: 50 })).toBeCloseTo(
      segs[0].length + segs[1].length + 50,
      6,
    );
    // from a fix: halfway between C and D is two and a half hops from A
    const match = matchToRoute(segs, east(C, HOP / 2), 1310)!;
    expect(metersAlong(segs, match)).toBeCloseTo(2.5 * HOP, -1);
  });
});

describe("GPS replaces the timetable position", () => {
  const fix = (p: LonLat, time: number, acc = 10) => ({
    lat: p[1],
    lon: p[0],
    acc,
    time,
  });

  it("shifts the vehicle by the lag the GPS shows and keeps it moving", () => {
    // the vehicle is really at the middle of A-B at 1110, the timetable says 1050
    const g = placeGps(segs, [fix(east(A, HOP / 2), 1110)], 1112)!;
    expect(g.lag).toBeCloseTo(60, 0);
    const atFix = gpsPositionAt(segs, g, 1110);
    expect(distance(atFix.pos, east(A, HOP / 2))).toBeLessThan(5);
    // ten seconds later it has moved on along the route at timetable speed
    const later = gpsPositionAt(segs, g, 1120);
    expect(distance(later.pos, east(A, HOP / 2 + HOP / 10))).toBeLessThan(5);
  });

  it("uses the median of several people on board", () => {
    const g = placeGps(
      segs,
      [
        fix(east(A, HOP / 2), 1110),
        fix(east(A, HOP / 2 - 50), 1110),
        fix(east(A, HOP * 0.9), 1110),
      ],
      1110,
    )!;
    expect(g.count).toBe(3);
    expect(g.lag).toBeCloseTo(60, 0);
  });

  it("shows the raw fix when it is not on the known route", () => {
    const p = east(B, 0, 2000);
    const g = placeGps(segs, [fix(p, 1100)], 1100)!;
    expect(g.lag).toBeNull();
    expect(gpsPositionAt(segs, g, 1105).pos).toEqual(p);
  });

  it("does not pull a fix beyond the known stretch onto its end", () => {
    // 120 m before the first stop, in line with the route: close, but not on the known stretch
    const g = placeGps(segs, [fix(east(A, -120), 1000)], 1000)!;
    expect(g.lag).toBeNull();
  });

  it("ignores old fixes", () => {
    expect(placeGps(segs, [fix(A, 1000)], 1100)).toBeNull();
  });
});

describe("own position dot while checked in", () => {
  const me = (p: LonLat, accuracy = 10) => ({ lat: p[1], lon: p[0], accuracy });
  const at = east(A, HOP / 2);

  it("hides behind the own vehicle drawn right on it", () => {
    // the GPS-placed vehicle sits on the track a few meters from the fix
    const g = placeGps(
      segs,
      [{ lat: at[1], lon: at[0], acc: 10, time: 1110 }],
      1110,
    )!;
    expect(
      ownDotCovered(
        gpsPositionAt(segs, g, 1110).pos,
        me(east(at, 0, 8)),
        false,
      ),
    ).toBe(true);
    // a fast train runs ahead of the last fix until the next one comes in
    expect(ownDotCovered(east(at, 40), me(at), false)).toBe(true);
  });

  it("stays when the vehicle is drawn somewhere else or not at all", () => {
    expect(ownDotCovered(east(at, 300), me(at), false)).toBe(false);
    expect(ownDotCovered(null, me(at), false)).toBe(false);
    expect(ownDotCovered(at, null, false)).toBe(false);
  });

  it("allows for the fix accuracy, but only so much", () => {
    expect(ownDotCovered(east(at, 80), me(at, 10), false)).toBe(false);
    expect(ownDotCovered(east(at, 80), me(at, 40), false)).toBe(true);
    expect(ownDotCovered(east(at, 150), me(at, 500), false)).toBe(false);
  });

  it("does not blink when the distance jitters around the limit", () => {
    expect(ownDotCovered(east(at, 70), me(at), false)).toBe(false);
    expect(ownDotCovered(east(at, 70), me(at), true)).toBe(true);
    expect(ownDotCovered(east(at, 120), me(at), true)).toBe(false);
  });
});

describe("check-in store", () => {
  const report = (over: Partial<CheckinReport> = {}): CheckinReport => ({
    trip: "trip-1",
    device: "device-0001",
    line: "S6",
    mode: "suburban",
    color: null,
    lat: 50,
    lon: 8,
    acc: 10,
    age: 0,
    ...over,
  });

  it("keeps one vehicle per device", () => {
    const store = new CheckinStore();
    store.report(report(), 1000);
    store.report(report({ trip: "trip-2" }), 1001);
    const feed = store.snapshot(1002);
    expect(feed.vehicles.map((v) => v.trip)).toEqual(["trip-2"]);
  });

  it("groups people on the same vehicle, newest fix first, without device ids", () => {
    const store = new CheckinStore();
    store.report(report({ device: "device-0001", age: 3 }), 1000);
    store.report(report({ device: "device-0002" }), 1000);
    const [v] = store.snapshot(1001).vehicles;
    expect(v.fixes).toHaveLength(2);
    expect(v.fixes[0].time).toBe(1000);
    expect(v.fixes[1].time).toBe(997);
    expect(JSON.stringify(v)).not.toContain("device");
  });

  it("drops a position at check-out and when it gets old", () => {
    const store = new CheckinStore();
    store.report(report(), 1000);
    store.end("device-0001", "trip-1");
    expect(store.snapshot(1001).vehicles).toHaveLength(0);
    store.report(report(), 1010);
    expect(store.snapshot(1200).vehicles).toHaveLength(0);
  });

  it("tells which devices share a fresh position on a vehicle", () => {
    const store = new CheckinStore();
    store.report(report({ device: "device-0001" }), 1000);
    store.report(report({ device: "device-0002", age: 50 }), 1000);
    store.report(report({ device: "device-0003", trip: "trip-2" }), 1000);
    expect(store.sharing("trip-1", 1020, 60).sort()).toEqual(["device-0001"]);
    expect(store.sharing("trip-1", 1005, 60).sort()).toEqual([
      "device-0001",
      "device-0002",
    ]);
    store.end("device-0001", "trip-1");
    expect(store.sharing("trip-1", 1020, 60)).toEqual([]);
  });

  it("ignores inaccurate and too frequent reports", () => {
    const store = new CheckinStore();
    expect(store.report(report({ acc: 400 }), 1000)).toBe(false);
    expect(store.report(report(), 1000)).toBe(true);
    expect(store.report(report({ lat: 50.001 }), 1000.5)).toBe(false);
  });

  it("validates reports", () => {
    expect(parseReport(report())).toEqual(report());
    expect(parseReport({ ...report(), lat: 91 })).toBeNull();
    expect(parseReport({ ...report(), mode: "rocket" })).toBeNull();
    expect(parseReport({ ...report(), device: "x" })).toBeNull();
    expect(
      parseReport({ ...report(), color: "not-a-color" })?.color,
    ).toBeNull();
    expect(parseEnd({ trip: "trip-1", device: "device-0001" })).toEqual({
      trip: "trip-1",
      device: "device-0001",
    });
    expect(parseEnd({ trip: "", device: "device-0001" })).toBeNull();
  });
});

describe("one check-in per account", () => {
  it("lets the check-in started last win and names the device it took over from", () => {
    const h = new CheckinHolder();
    expect(h.claim("phone-0001", "trip-1", 100, 1000)).toEqual({
      ok: true,
      displaced: null,
    });
    expect(h.claim("phone-0001", "trip-1", 100, 1005)).toEqual({
      ok: true,
      displaced: null,
    });
    expect(h.claim("tablet-0002", "trip-2", 200, 1010)).toEqual({
      ok: true,
      displaced: { device: "phone-0001", trip: "trip-1" },
    });
    // the phone keeps reporting its older check-in: it is over
    expect(h.claim("phone-0001", "trip-1", 100, 1015)).toEqual({ ok: false });
    // a new check-in on the phone takes over again
    expect(h.claim("phone-0001", "trip-3", 300, 1020)).toEqual({
      ok: true,
      displaced: { device: "tablet-0002", trip: "trip-2" },
    });
  });

  it("frees the check-in at check-out and when its device goes silent", () => {
    const h = new CheckinHolder();
    h.claim("tablet-0002", "trip-2", 200, 1000);
    expect(h.release("phone-0001")).toBe(false);
    expect(
      h.claim("phone-0001", "trip-1", 100, 1000 + HOLDER_STALE_SECONDS + 1).ok,
    ).toBe(true);
    expect(h.release("phone-0001")).toBe(true);
    expect(h.claim("tablet-0002", "trip-2", 50, 2000)).toEqual({
      ok: true,
      displaced: null,
    });
  });

  it("validates claims", () => {
    expect(
      parseClaim({ trip: "trip-1", device: "device-0001", started: 123 }),
    ).toEqual({ trip: "trip-1", device: "device-0001", started: 123 });
    expect(
      parseClaim({ trip: "trip-1", device: "x", started: 123 }),
    ).toBeNull();
    expect(parseStarted({ started: "soon" })).toBe(0);
    expect(parseStarted({})).toBe(0);
  });
});

describe("check-in API", () => {
  const store = new CheckinStore();
  const stub = {
    report: (r: CheckinReport) => store.report(r, Date.now() / 1000),
    end: (device: string, trip: string) => store.end(device, trip),
    snapshot: () => store.snapshot(Date.now() / 1000),
  };
  const env = {
    UPSTREAM_BASE: "https://upstream.test",
    USER_AGENT: "test",
    CHECKIN_HUB: { idFromName: () => "global", get: () => stub },
  } as unknown as Env;
  const ctx = {
    waitUntil: () => undefined,
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;
  const call = (path: string, init?: RequestInit) =>
    worker.fetch(
      new Request(`https://api.test${path}`, init) as Parameters<
        typeof worker.fetch
      >[0],
      env,
      ctx,
    );
  const post = (path: string, body: unknown) =>
    call(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("takes reports and check-outs", async () => {
    const body = {
      trip: "trip-9",
      device: "device-0009",
      line: "U4",
      mode: "subway",
      color: null,
      lat: 50.1,
      lon: 8.6,
      acc: 12,
      age: 1,
    };
    const res = await post("/api/checkin", body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, accepted: true });
    expect(
      store.snapshot(Date.now() / 1000).vehicles.map((v) => v.trip),
    ).toContain("trip-9");

    expect(
      (
        await post("/api/checkin/end", {
          trip: "trip-9",
          device: "device-0009",
        })
      ).status,
    ).toBe(200);
    expect(
      store.snapshot(Date.now() / 1000).vehicles.map((v) => v.trip),
    ).not.toContain("trip-9");
  });

  it("rejects broken reports and other methods", async () => {
    expect((await post("/api/checkin", { trip: "x" })).status).toBe(400);
    expect(
      (await call("/api/checkin", { method: "POST", body: "not json" })).status,
    ).toBe(400);
    expect((await post("/api/trip", {})).status).toBe(405);
  });

  it("serves the GPS feed", async () => {
    store.report(
      {
        ...parseReport({
          trip: "trip-7",
          device: "device-0007",
          line: "12",
          mode: "tram",
          lat: 50,
          lon: 8,
          acc: 5,
        })!,
      },
      Date.now() / 1000,
    );
    const res = await call("/api/gps");
    expect(res.status).toBe(200);
    const feed = (await res.json()) as { vehicles: { trip: string }[] };
    expect(feed.vehicles.map((v) => v.trip)).toContain("trip-7");
  });
});
