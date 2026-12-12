import { Preferences } from '@capacitor/preferences'

/**
 * Small JSON store on Capacitor Preferences: native key/value storage in the
 * apps (the OS may wipe a webview's localStorage), localStorage on the web.
 */

/** Reads a stored value; takes over what older builds kept in localStorage. */
export async function loadJson<T>(key: string, fallback: T): Promise<T> {
  try {
    let { value } = await Preferences.get({ key })
    if (value === null) {
      value = localStorage.getItem(key)
      if (value !== null) {
        await Preferences.set({ key, value })
        localStorage.removeItem(key)
      }
    }
    return (value === null ? null : (JSON.parse(value) as T)) ?? fallback
  } catch {
    return fallback
  }
}

export function saveJson(key: string, value: unknown): void {
  Preferences.set({ key, value: JSON.stringify(value) }).catch(() => {})
}
