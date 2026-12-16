/**
 * The DHID of the stop place of a Transitous stop id: "de-DELFI_de:05315:11201"
 * (a station) and "de-DELFI_de:07111:010001:72:02" (one of its platforms) are
 * both "de:…:…" after the feed name; platforms are not asked for, their station is.
 * Only German stops have one (DHID: the ids of the German timetable, used by DB too).
 */
export function stopPlaceDhid(stopId: string | null | undefined): string | null {
  if (!stopId) return null
  const raw = stopId.slice(stopId.indexOf('_') + 1)
  return raw.match(/^(de:\d{5}:\d+)(?::|$)/)?.[1] ?? null
}
