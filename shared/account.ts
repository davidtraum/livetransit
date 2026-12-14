/**
 * Accounts (sign-in with Google): levels and rides. Shared by the app (profile,
 * chat) and the worker (keeps the points, puts the level on chat messages).
 */

export const ACCOUNT = {
  /** one point per this many seconds checked in on board */
  secondsPerPoint: 60,
  /** reaching level n+1 takes n times this many points more than level n (30, 60, 90, …) */
  levelStep: 30,
  /** a report on the same vehicle within this time continues the ride, the whole gap counts */
  continueSeconds: 30 * 60,
  /** reports closer together than this add nothing */
  minReportGapSeconds: 2,
  /** rides are kept for this many months; older ones fall off the history (the points stay) */
  keepMonths: 60,
  /** at most this many rides per month are kept (the oldest of the month go) */
  maxRidesPerMonth: 1000,
  /** rides that come with the account view (the profile); the rest via GET /api/me/rides */
  recentRides: 10,
  /** delays (seconds) a report can carry: early by up to an hour, late by up to a day */
  minDelaySeconds: -3600,
  maxDelaySeconds: 24 * 3600,
  /** longest distance (meters) a ride can count */
  maxRideMeters: 3_000_000,
  /** sessions (signed-in devices) per account; the oldest one goes */
  maxSessions: 10,
  /** a session nobody used for this long is gone */
  sessionIdleSeconds: 180 * 24 * 3600,
  /** largest profile picture upload in bytes */
  maxPictureBytes: 100 * 1024,
  /** the app scales profile pictures to this many pixels square */
  pictureSize: 256,
} as const

/** Points needed to reach `level` (level 1 needs none). */
export function pointsForLevel(level: number): number {
  const l = Math.max(1, Math.floor(level))
  return (ACCOUNT.levelStep * (l - 1) * l) / 2
}

export interface LevelInfo {
  level: number
  /** points collected since reaching this level */
  current: number
  /** points this level spans, from its start to the next level */
  span: number
  /** points still missing for the next level */
  missing: number
}

/** Level for a number of points: 0–29 is level 1, 30–89 level 2, 90–179 level 3, … */
export function levelInfo(points: number): LevelInfo {
  const p = Math.max(0, Math.floor(Number.isFinite(points) ? points : 0))
  let level = Math.max(1, Math.floor((1 + Math.sqrt(1 + (8 * p) / ACCOUNT.levelStep)) / 2))
  // guard against floating point at the edges
  while (pointsForLevel(level + 1) <= p) level++
  while (level > 1 && pointsForLevel(level) > p) level--
  const start = pointsForLevel(level)
  const next = pointsForLevel(level + 1)
  return { level, current: p - start, span: next - start, missing: next - p }
}

export const levelFor = (points: number) => levelInfo(points).level

/** Whole points for a number of seconds on board. */
export const pointsFor = (seconds: number) => Math.floor(Math.max(0, seconds) / ACCOUNT.secondsPerPoint)
