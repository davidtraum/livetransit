export type HitKind = 'trip' | 'stop'

export interface MapHit {
  kind: HitKind
  id: string
  /** pixels between the finger and the feature's anchor */
  dist: number
  /** draw order, compared element by element: higher is painted on top */
  z: number[]
}

/** Features this much farther away than the closest one count as just as close. */
export const TIE_PX = 3

function above(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d) return d
  }
  return 0
}

/**
 * Picks what a tap on the map means. The closest feature wins; when several are
 * (almost) equally close, e.g. two trains standing on the same spot in a station,
 * the one painted on top wins, so the tap opens what the user sees. Tapping such a
 * stack again while its top vehicle is selected opens the next vehicle beneath it,
 * so the hidden ones can be reached too.
 */
export function pickHit(hits: MapHit[], selected: { trip: string | null; stop: string | null }): MapHit | null {
  if (!hits.length) return null
  const min = Math.min(...hits.map((h) => h.dist))
  const seen = new Set<string>()
  const ties = hits
    .filter((h) => h.dist <= min + TIE_PX)
    .sort((a, b) => above(b.z, a.z) || a.dist - b.dist)
    .filter((h) => {
      const key = `${h.kind}:${h.id}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  const top = ties[0]!
  if (top.kind === 'trip' && top.id === selected.trip) {
    const next = ties.find((h) => h.kind === 'trip' && h.id !== top.id)
    if (next) return next
  }
  return top
}
