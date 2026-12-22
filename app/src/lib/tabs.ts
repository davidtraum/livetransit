import type { RouteRecordNameGeneric, Router } from 'vue-router'
import { loadJson, saveJson } from './storage'

/**
 * The tabs of the main navigation and the pages that belong to each. The tab
 * looked at last is kept with Capacitor Preferences, so the app opens there
 * again on the next start.
 */

export const TABS = ['map', 'journey', 'germany', 'profile'] as const
export type Tab = (typeof TABS)[number]

/**
 * The page a tab leads to. The journey tab opens the journey you are on; with
 * none, that page leads on to the planner (`/connections`).
 */
export const TAB_PATH: Record<Tab, string> = {
  map: '/',
  journey: '/journey',
  germany: '/stats',
  profile: '/profile',
}

const KEY = 'livetransit.tab'

/** The planner had a tab of its own before; it is part of the journey tab now. */
const FORMER: Record<string, Tab> = { planner: 'journey' }

const isTab = (v: unknown): v is Tab => TABS.includes(v as Tab)

/** The tab a page belongs to; null for pages outside the tabs (chat, privacy). */
export function tabOf(name: RouteRecordNameGeneric): Tab | null {
  switch (name) {
    case 'home':
    case 'trip':
    case 'stop':
      return 'map'
    // the planner and the journey share a tab; the journey on the map belongs to it
    case 'planner':
    case 'journey':
    case 'journeyMap':
    case 'journeyStop':
      return 'journey'
    case 'germany':
      return 'germany'
    // the own statistics, the rides and the settings belong to the profile
    case 'profile':
    case 'stats':
    case 'rides':
    case 'settings':
      return 'profile'
    default:
      return null
  }
}

/**
 * Opens the tab looked at last, unless the app was started with a link to a
 * page (a vehicle, the privacy page, ...); from then on remembers every
 * change of tab. Call once, before the app mounts, so the map does not flash.
 */
export async function restoreTab(router: Router): Promise<void> {
  let last = await loadJson<unknown>(KEY, null)
  if (typeof last === 'string' && last in FORMER) last = FORMER[last]
  const start = router.resolve(router.options.history.location)
  if (isTab(last) && last !== 'map' && start.name === 'home') {
    await router.replace(TAB_PATH[last]).catch(() => undefined)
  }
  router.afterEach((to, _from, failure) => {
    const tab = tabOf(to.name)
    if (failure || !tab || tab === last) return
    last = tab
    saveJson(KEY, tab)
  })
}
