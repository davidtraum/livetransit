import type { ModeGroup } from '@shared/types'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { loadJson, saveJson } from '@/lib/storage'
import de from './de'
import { detectLocale, LOCALES, preferredLanguages, type Locale } from './detect'
import en from './en'
import it from './it'
import pl from './pl'
import { polishPlural } from './plural'

/**
 * App texts in German, English, Polish and Italian. The language follows the
 * browser / device setting unless one is picked in the profile; German is the
 * source language and fills any gap in a translation.
 */

/** A language picked in the profile, or 'auto' for the device language. */
export type LanguageChoice = Locale | 'auto'

const CHOICE_KEY = 'livetransit.language'

const isChoice = (v: unknown): v is LanguageChoice => v === 'auto' || LOCALES.includes(v as Locale)

/** Read synchronously, so the app starts in the right language; also kept with Capacitor Preferences. */
function storedChoice(): LanguageChoice {
  try {
    const v = typeof localStorage === 'undefined' ? null : localStorage.getItem(CHOICE_KEY)
    return isChoice(v) ? v : 'auto'
  } catch {
    return 'auto'
  }
}

const resolve = (choice: LanguageChoice): Locale => (choice === 'auto' ? detectLocale(preferredLanguages()) : choice)

/** What is picked in the profile. */
export const languageChoice = ref<LanguageChoice>(storedChoice())

export const i18n = createI18n({
  legacy: false,
  globalInjection: true,
  locale: resolve(languageChoice.value),
  fallbackLocale: 'de',
  messages: { de, en, pl, it },
  pluralRules: { pl: polishPlural },
})

/** The language the app speaks right now. */
export const currentLocale = (): Locale => i18n.global.locale.value as Locale

function apply(choice: LanguageChoice) {
  languageChoice.value = choice
  const locale = resolve(choice)
  i18n.global.locale.value = locale
  if (typeof document !== 'undefined') document.documentElement.lang = locale
}

apply(languageChoice.value)

/** Switches the language right away and remembers the choice. */
export function setLanguage(choice: LanguageChoice) {
  apply(choice)
  try {
    if (choice === 'auto') localStorage.removeItem(CHOICE_KEY)
    else localStorage.setItem(CHOICE_KEY, choice)
  } catch {
    /* private mode */
  }
  saveJson(CHOICE_KEY, choice)
}

/** The OS may wipe a webview's localStorage: takes the choice back from Preferences (call once at start). */
export async function restoreLanguage(): Promise<void> {
  const saved = await loadJson<unknown>(CHOICE_KEY, null)
  if (isChoice(saved) && saved !== languageChoice.value && storedChoice() === 'auto') setLanguage(saved)
}

/** Translation for code outside components (composables, helpers). */
export const t = i18n.global.t

const INTL_LOCALES: Record<Locale, string> = { de: 'de-DE', en: 'en-GB', pl: 'pl-PL', it: 'it-IT' }

/** Locale for Intl formatting of times, dates and numbers. */
export const intlLocale = (): string => INTL_LOCALES[currentLocale()]

export function modeLabel(mode: ModeGroup): string {
  return t(`modes.${mode}`)
}

/** "1,2" / "1.2" */
export function formatNumber(value: number, digits = 0): string {
  return value.toLocaleString(intlLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

/** "450 m", "1,2 km", "23 km": rounded to 10 m, one decimal below 10 km. */
export function formatDistance(meters: number): string {
  const rounded = Math.round(meters / 10) * 10
  if (rounded < 1000) return `${Math.max(10, rounded)} m`
  return `${formatNumber(meters / 1000, meters < 10_000 ? 1 : 0)} km`
}
