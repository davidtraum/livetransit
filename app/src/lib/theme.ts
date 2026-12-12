import type { ModeGroup } from '@shared/types'

/** Colors only; the names are translated (modes.* in i18n, see modeLabel). */
export interface ModeStyle {
  color: string
  dark: string
  text: string
}

/** One bright color per vehicle class, each with a darker "edge" shade. */
export const MODE_STYLE: Record<ModeGroup, ModeStyle> = {
  longdistance: { color: '#ff4b4b', dark: '#ea2b2b', text: '#ffffff' },
  regional: { color: '#1cb0f6', dark: '#1899d6', text: '#ffffff' },
  suburban: { color: '#58cc02', dark: '#58a700', text: '#ffffff' },
  subway: { color: '#2b70c9', dark: '#1f5aa6', text: '#ffffff' },
  monorail: { color: '#00c2a8', dark: '#00a08b', text: '#ffffff' },
  tram: { color: '#ff9600', dark: '#e08300', text: '#ffffff' },
  bus: { color: '#ce82ff', dark: '#a568cc', text: '#ffffff' },
  coach: { color: '#ffc800', dark: '#e0a800', text: '#4b4b4b' },
}

/**
 * Feeds often append the train number: "RB34 (15734)". Badges show the line,
 * the number goes into the detail text.
 */
export function splitLineName(line: string): { line: string; number: string | null } {
  const m = line.match(/^(.+?)\s*\((\d+)\)$/)
  return m ? { line: m[1], number: m[2] } : { line, number: null }
}
