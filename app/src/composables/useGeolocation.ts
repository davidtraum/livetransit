import { Capacitor } from '@capacitor/core'
import { Geolocation, type Position } from '@capacitor/geolocation'
import { ref, shallowRef } from 'vue'

export interface UserPosition {
  lat: number
  lon: number
  accuracy: number
}

export const userPosition = shallowRef<UserPosition | null>(null)
export const locating = ref(false)

/**
 * Why no position could be found:
 * - `denied`: the user refused the app or website access to the location
 * - `blocked`: the website is allowed, but the device refuses anyway (location
 *   turned off, or the browser app itself lacks the system permission)
 * - `unavailable`: no fix in time (indoors, weak signal, …)
 */
export type LocationProblem = 'denied' | 'blocked' | 'unavailable'

export class LocationError extends Error {
  constructor(readonly problem: LocationProblem) {
    super(`location ${problem}`)
  }
}

/** i18n key of the message for a failed location attempt */
export function locationMessageKey(e: unknown): string {
  return `location.${e instanceof LocationError ? e.problem : 'unavailable'}`
}

let watchId: string | null = null

function apply(p: Position) {
  userPosition.value = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }
}

export async function ensurePermission() {
  if (!Capacitor.isNativePlatform()) return // the browser asks on its own
  const status = await Geolocation.checkPermissions()
  if (status.location === 'granted') return
  const requested = await Geolocation.requestPermissions({ permissions: ['location'] })
  if (requested.location !== 'granted') throw new LocationError('denied')
}

async function sitePermission(): Promise<PermissionState | null> {
  try {
    return (await navigator.permissions?.query({ name: 'geolocation' }))?.state ?? null
  } catch {
    return null
  }
}

/** Browsers report a refused permission as code 1 (PERMISSION_DENIED), timeouts as 3. */
export function isPermissionError(err: unknown): boolean {
  if (err instanceof LocationError) return err.problem !== 'unavailable'
  const code = (err as { code?: unknown } | null)?.code
  if (code === 1) return true
  if (typeof code === 'number') return false
  return /denied|permission/i.test(String((err as Error | null)?.message ?? err))
}

/**
 * Tells a refused site permission apart from a device that blocks the location
 * although the site is allowed: Chrome on Android reports both as code 1.
 */
export async function classifyLocationError(err: unknown): Promise<LocationError> {
  if (err instanceof LocationError) return err
  if (!isPermissionError(err)) return new LocationError('unavailable')
  if (!Capacitor.isNativePlatform() && (await sitePermission()) === 'granted') return new LocationError('blocked')
  return new LocationError('denied')
}

/** One-shot fix, then keeps the position updated in the background. */
export async function locate(): Promise<UserPosition> {
  locating.value = true
  try {
    await ensurePermission()
    let p: Position
    try {
      p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 12_000, maximumAge: 15_000 })
    } catch (e) {
      if (isPermissionError(e)) throw e
      // no precise fix in time (indoors, …): a coarse or recent position is better than none
      p = await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout: 15_000, maximumAge: 300_000 })
    }
    apply(p)
    void startWatching()
    return userPosition.value!
  } catch (e) {
    throw await classifyLocationError(e)
  } finally {
    locating.value = false
  }
}

async function startWatching() {
  if (watchId) return
  watchId = await Geolocation.watchPosition({ enableHighAccuracy: true, maximumAge: 5_000 }, (p) => {
    if (p) apply(p)
  })
}
