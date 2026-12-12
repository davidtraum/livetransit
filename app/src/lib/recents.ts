/** Lists of recently used things, newest first. Pure helpers, no storage. */

/** Puts `item` on top, drops an older entry with the same key, keeps at most `max`. */
export function pushRecent<T>(list: readonly T[], item: T, key: (t: T) => string, max: number): T[] {
  const k = key(item)
  return [item, ...list.filter((t) => key(t) !== k)].slice(0, max)
}

/** Lower case without accents, so "koln" finds "Köln". */
export function normalize(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
}

/** Entries whose name contains the typed text, in their recent order. */
export function matchRecents<T extends { name: string }>(list: readonly T[], query: string): T[] {
  const q = normalize(query)
  if (!q) return []
  return list.filter((t) => normalize(t.name).includes(q))
}
