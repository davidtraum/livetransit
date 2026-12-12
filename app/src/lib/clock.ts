/**
 * Device clocks can be off by minutes, which would put every vehicle in the
 * wrong place. We keep an offset to the server's clock and use it everywhere.
 */
let offsetSeconds = 0

/** Measures the offset against a fresh server timestamp (epoch seconds). */
export async function syncClock(fetchServerTime: () => Promise<number>) {
  const t0 = Date.now()
  const server = await fetchServerTime()
  const t1 = Date.now()
  const offset = server - (t0 + t1) / 2000
  // ignore sub-second noise, only correct clocks that are really off
  offsetSeconds = Math.abs(offset) > 1.5 ? offset : 0
}

export function serverNow(): number {
  return Date.now() / 1000 + offsetSeconds
}

export function formatTime(epochSeconds: number | null | undefined): string {
  if (epochSeconds == null) return '–'
  return new Date(epochSeconds * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
}

export function delayMinutes(actual: number | null, scheduled: number | null): number | null {
  if (actual == null || scheduled == null) return null
  return Math.round((actual - scheduled) / 60)
}
