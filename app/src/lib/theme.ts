import type { ModeGroup } from '@shared/types'

/** Colors only; the names are translated (modes.* in i18n, see modeLabel). */
export interface ModeStyle {
  color: string
  dark: string
  text: string
}

/** One calm, clearly distinct color per vehicle class, each with a darker shade for outlines. */
export const MODE_STYLE: Record<ModeGroup, ModeStyle> = {
  longdistance: { color: '#d9414a', dark: '#b3313a', text: '#ffffff' },
  regional: { color: '#3a8fd0', dark: '#2a72aa', text: '#ffffff' },
  suburban: { color: '#2f9e44', dark: '#237a35', text: '#ffffff' },
  subway: { color: '#2f5fb0', dark: '#244b8c', text: '#ffffff' },
  monorail: { color: '#1a9688', dark: '#12776b', text: '#ffffff' },
  tram: { color: '#e07b1f', dark: '#b8620f', text: '#ffffff' },
  bus: { color: '#8a63c7', dark: '#6c4aa6', text: '#ffffff' },
  coach: { color: '#e3b12b', dark: '#b58a12', text: '#23272b' },
  /** trips the feed says nothing about: a neutral grey, so they don't pass for a class they may not be */
  other: { color: '#6b7480', dark: '#525a64', text: '#ffffff' },
}

/**
 * Feeds often append the train number: "RB34 (15734)". Badges show the line,
 * the number goes into the detail text.
 */
export function splitLineName(line: string): { line: string; number: string | null } {
  const m = line.match(/^(.+?)\s*\((\d+)\)$/)
  return m ? { line: m[1], number: m[2] } : { line, number: null }
}
