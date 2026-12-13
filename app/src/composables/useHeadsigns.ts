import { reactive } from 'vue'
import { fetchTrip } from '@/lib/api'

/*
 * Map tiles only know the stretch a vehicle covers right now, not where it is
 * heading. The destination comes from the trip details (cached by the worker),
 * loaded only for the vehicles a list shows and kept for the session.
 */
const MAX_PARALLEL = 4
/** trip id → final stop; null = could not be loaded */
const headsigns = reactive(new Map<string, string | null>())
const pending = new Set<string>()
/** per list: the trip ids it shows right now, in display order */
const wanted = new Map<symbol, string[]>()

function pump() {
  for (const ids of wanted.values()) {
    for (const id of ids) {
      if (pending.size >= MAX_PARALLEL) return
      if (headsigns.has(id) || pending.has(id)) continue
      pending.add(id)
      fetchTrip(id)
        .then((d) => headsigns.set(id, d.headsign ?? d.stops[d.stops.length - 1]?.name ?? null))
        .catch(() => headsigns.set(id, null))
        .finally(() => {
          pending.delete(id)
          pump()
        })
    }
  }
}

/** One list of vehicles that shows where they are heading. */
export function useHeadsigns() {
  const key = Symbol('headsigns')
  return {
    /** Loads the destinations of these trips, replacing the list's previous ones; [] stops loading for this list. */
    want(ids: string[]) {
      if (ids.length) wanted.set(key, ids)
      else wanted.delete(key)
      pump()
    },
    /** Final stop of the trip: undefined = still loading, null = unknown. */
    headsign(id: string): string | null | undefined {
      return headsigns.get(id)
    },
  }
}
