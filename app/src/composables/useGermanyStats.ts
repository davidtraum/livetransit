import { hasLineRanking, type GermanyStats, type HeatStats, type LineStats, type StatFilter, type StatPeriod } from '@shared/stats'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import { fetchGermanyStats, fetchHeatStats, fetchLineStats } from '@/lib/api'
import type { Order, RegionLevel, SortBy } from '@/lib/germanyStats'

/*
 * The statistics tab: what is picked in it and the data for it. Both stay while
 * the app runs, so coming back from a train on the map finds the same page.
 */

export const SECTIONS = ['overview', 'map', 'regions', 'trains'] as const
export type Section = (typeof SECTIONS)[number]

export const section = ref<Section>('overview')
export const period = ref<StatPeriod>('today')
const pickedFilter = ref<StatFilter>('trains')
/** Lines are not ranked for buses: there it goes by all trains instead, the other pages keep the buses. */
export const filter = computed<StatFilter>({
  get: () => (section.value === 'trains' && !hasLineRanking(pickedFilter.value) ? 'trains' : pickedFilter.value),
  set: (f) => (pickedFilter.value = f),
})

export const level = ref<RegionLevel>('states')
export const regionSort = ref<SortBy>('delay')
export const regionOrder = ref<Order>('late')
export const lineSort = ref<SortBy>('delay')
export const lineOrder = ref<Order>('late')

/** The place picked on the map: key of a state or a district, and where it was tapped. */
export const place = ref<{ key: string; at?: { lat: number; lon: number } } | null>(null)

/** Shows a state or district on the map. */
export function showPlace(key: string) {
  place.value = { key }
  section.value = 'map'
}

/* ---- data ---- */

export interface Loaded<T> {
  /** what was loaded last; still that of before while `stale` */
  data: ShallowRef<T | null>
  /** something else is picked than `data` is for */
  stale: ComputedRef<boolean>
  failed: Ref<boolean>
  load: () => Promise<void>
}

/** Newer than this it is not loaded again: the server measures every 10 minutes. */
const FRESH_MS = 2 * 60_000
const KEPT = 12

/** Data for whatever `key` says is picked, kept for a while so that going back and forth is instant. */
function loaded<T>(key: () => string, fetcher: (signal: AbortSignal) => Promise<T>): Loaded<T> {
  const data = shallowRef<T | null>(null)
  const dataKey = ref<string | null>(null)
  const failed = ref(false)
  const kept = new Map<string, { value: T; at: number }>()
  let request: { key: string; controller: AbortController } | null = null

  async function load() {
    const wanted = key()
    const known = kept.get(wanted)
    if (known) {
      data.value = known.value
      dataKey.value = wanted
      failed.value = false
    }
    if (request?.key === wanted) return
    request?.controller.abort()
    request = null
    if (known && Date.now() - known.at < FRESH_MS) return
    const mine = (request = { key: wanted, controller: new AbortController() })
    failed.value = false
    try {
      const value = await fetcher(mine.controller.signal)
      if (request !== mine) return
      kept.delete(wanted)
      kept.set(wanted, { value, at: Date.now() })
      if (kept.size > KEPT) kept.delete(kept.keys().next().value!)
      data.value = value
      dataKey.value = wanted
    } catch {
      // with older numbers there is still something to show
      if (request === mine) failed.value = !kept.has(wanted)
    } finally {
      if (request === mine) request = null
    }
  }

  return { data, stale: computed(() => dataKey.value !== key()), failed, load }
}

export const germany = loaded<GermanyStats>(
  () => period.value,
  (signal) => fetchGermanyStats(period.value, signal),
)
export const heat = loaded<HeatStats>(
  () => `${period.value}|${filter.value}`,
  (signal) => fetchHeatStats(period.value, filter.value, signal),
)
export const lines = loaded<LineStats>(
  () => `${period.value}|${filter.value}`,
  (signal) => fetchLineStats(period.value, filter.value, signal),
)
/** The latest vehicles right now, whatever period is picked. */
export const latest = loaded<LineStats>(
  () => filter.value,
  (signal) => fetchLineStats('now', filter.value, signal),
)

const REFRESH_MS = 60_000

/** Loads what a page needs, again when something else is picked and as long as the page is open. */
export function useLoaded(...sources: Pick<Loaded<unknown>, 'load'>[]) {
  const loadAll = () => {
    if (document.visibilityState === 'visible') for (const s of sources) void s.load()
  }
  let timer: ReturnType<typeof setInterval> | undefined
  watch([period, filter], loadAll)
  onMounted(() => {
    loadAll()
    timer = setInterval(loadAll, REFRESH_MS)
    document.addEventListener('visibilitychange', loadAll)
  })
  onBeforeUnmount(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', loadAll)
  })
}
