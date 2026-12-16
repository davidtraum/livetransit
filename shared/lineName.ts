/**
 * Feeds often append the train number: "RB34 (15734)". Badges show the line,
 * the number goes into the detail text.
 */
export function splitLineName(line: string): { line: string; number: string | null } {
  const m = line.match(/^(.+?)\s*\((\d+)\)$/)
  return m ? { line: m[1], number: m[2] } : { line, number: null }
}
