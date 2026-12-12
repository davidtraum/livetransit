import type { ModeGroup } from '@shared/types'
import { createI18n } from 'vue-i18n'
import de from './de'
import { detectLocale, preferredLanguages, type Locale } from './detect'
import en from './en'
import it from './it'
import pl from './pl'
import { polishPlural } from './plural'

/**
 * App texts in German, English, Polish and Italian. The language follows the
 * browser / device setting; German is the source language and fills any gap in a translation.
 */
export const locale: Locale = detectLocale(preferredLanguages())

export const i18n = createI18n({
  legacy: false,
  globalInjection: true,
  locale,
  fallbackLocale: 'de',
  messages: { de, en, pl, it },
  pluralRules: { pl: polishPlural },
})

if (typeof document !== 'undefined') document.documentElement.lang = locale

/** Translation for code outside components (composables, helpers). */
export const t = i18n.global.t

const INTL_LOCALES: Record<Locale, string> = { de: 'de-DE', en: 'en-GB', pl: 'pl-PL', it: 'it-IT' }

/** Locale for Intl formatting of times, dates and numbers. */
export const intlLocale = INTL_LOCALES[locale]

export function modeLabel(mode: ModeGroup): string {
  return t(`modes.${mode}`)
}

/** "1,2" / "1.2" */
export function formatNumber(value: number, digits = 0): string {
  return value.toLocaleString(intlLocale, { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

/** "450 m", "1,2 km", "23 km": rounded to 10 m, one decimal below 10 km. */
export function formatDistance(meters: number): string {
  const rounded = Math.round(meters / 10) * 10
  if (rounded < 1000) return `${Math.max(10, rounded)} m`
  return `${formatNumber(meters / 1000, meters < 10_000 ? 1 : 0)} km`
}
