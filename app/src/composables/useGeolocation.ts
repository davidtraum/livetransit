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

let watchId: string | null = null

function apply(p: Position) {
  userPosition.value = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }
}

export async function ensurePermission() {
  if (!Capacitor.isNativePlatform()) return // the browser asks on its own
  const status = await Geolocation.checkPermissions()
  if (status.location === 'granted') return
  const requested = await Geolocation.requestPermissions({ permissions: ['location'] })
  if (requested.location !== 'granted') throw new Error('permission denied')
}

/** One-shot fix, then keeps the position updated in the background. */
export async function locate(): Promise<UserPosition> {
  locating.value = true
  try {
    await ensurePermission()
    const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 12_000, maximumAge: 15_000 })
    apply(p)
    void startWatching()
    return userPosition.value!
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
