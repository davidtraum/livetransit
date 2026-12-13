import { Geolocation } from '@capacitor/geolocation'
import { ensurePermission } from '@/composables/useGeolocation'

export interface Fix {
  lat: number
  lon: number
  /** meters */
  accuracy: number
  /** m/s as measured by the device; null when unknown (iOS reports -1) */
  speed: number | null
  /** when the fix was taken, device clock in ms */
  timestamp: number
}

export interface LocationWatch {
  stop(): Promise<void>
}

export class LocationDenied extends Error {
  constructor() {
    super('location permission denied')
  }
}

/**
 * Continuous high-accuracy position updates for the GPS check-in.
 *
 * The one place to swap in a background location plugin for the native apps:
 * `@capacitor/geolocation` (and the browser) only deliver updates while the
 * app is in the foreground. Everything else only sees `Fix`es.
 */
export async function watchLocation(onFix: (fix: Fix) => void, onError: (e: Error) => void): Promise<LocationWatch> {
  try {
    await ensurePermission()
  } catch {
    throw new LocationDenied()
  }
  const id = await Geolocation.watchPosition({ enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 }, (p, err) => {
    if (p) {
      const { latitude: lat, longitude: lon, accuracy, speed } = p.coords
      onFix({ lat, lon, accuracy, speed: speed ?? null, timestamp: p.timestamp })
    } else if (err) {
      // browsers report a refused permission as code 1
      const denied = (err as { code?: number }).code === 1 || /denied/i.test(String((err as Error).message ?? err))
      onError(denied ? new LocationDenied() : new Error(String((err as Error).message ?? err)))
    }
  })
  return { stop: () => Geolocation.clearWatch({ id }) }
}
