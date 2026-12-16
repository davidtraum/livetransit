export const LOCALES = ['de', 'en', 'pl', 'it'] as const
export type Locale = (typeof LOCALES)[number]

/** Locale for Intl formatting of times, dates and numbers, per app language. */
export const INTL_LOCALES: Record<Locale, string> = { de: 'de-DE', en: 'en-GB', pl: 'pl-PL', it: 'it-IT' }

/** For languages the app does not speak: English is understood more widely than German, Polish or Italian. */
export const DEFAULT_LOCALE: Locale = 'en'

/**
 * Picks the app language from the user's preferred languages (most preferred
 * first, as in `navigator.languages`): the first one we have wins, regional
 * variants included ("de-AT" → de, "en-US" → en, "pl-PL" → pl, "it-CH" → it).
 */
export function detectLocale(preferred: readonly string[]): Locale {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split(/[-_]/)[0]
    const hit = LOCALES.find((l) => l === base)
    if (hit) return hit
  }
  return DEFAULT_LOCALE
}

/** The browser's / device's preferred languages; the webview of the native apps follows the OS setting. */
export function preferredLanguages(): string[] {
  if (typeof navigator === 'undefined') return []
  if (navigator.languages?.length) return [...navigator.languages]
  return navigator.language ? [navigator.language] : []
}
