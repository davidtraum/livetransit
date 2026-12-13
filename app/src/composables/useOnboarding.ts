import { ref } from 'vue'
import { loadJson, saveJson } from '@/lib/storage'

/*
 * The tutorial on the first start: shown once per install, remembered with
 * Capacitor Preferences (native key/value storage in the apps, localStorage
 * on the web), so it does not come back after the OS clears the webview.
 */

const KEY = 'livetransit.onboarding'
/** Version of the tutorial that was seen; raise it to show a reworked tutorial once more. */
export const ONBOARDING_VERSION = 2

export const onboardingOpen = ref(false)

/** Opens the tutorial unless this version was already seen (call once at start). */
export async function loadOnboarding(): Promise<void> {
  const seen = await loadJson<unknown>(KEY, 0)
  if (typeof seen !== 'number' || seen < ONBOARDING_VERSION) onboardingOpen.value = true
}

/** Closes the tutorial for good, finished or skipped. */
export function finishOnboarding(): void {
  onboardingOpen.value = false
  saveJson(KEY, ONBOARDING_VERSION)
}
