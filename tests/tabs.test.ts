import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type RouterHistory } from 'vue-router'

// Capacitor Preferences, as the app's storage helper sees it
const stored = new Map<string, unknown>()
const saveJson = vi.fn((key: string, value: unknown) => void stored.set(key, value))
vi.mock('../app/src/lib/storage', () => ({
  loadJson: async (key: string, fallback: unknown) => (stored.has(key) ? stored.get(key) : fallback),
  saveJson,
}))

const { restoreTab, tabOf } = await import('../app/src/lib/tabs')

const KEY = 'livetransit.tab'
const page = { render: () => null }

/** The app's pages (see app/src/router.ts), without their components. */
function makeRouter(history: RouterHistory = createMemoryHistory()) {
  return createRouter({
    history,
    routes: [
      { path: '/', name: 'home', component: page },
      { path: '/trip/:id', name: 'trip', component: page },
      { path: '/stop/:id', name: 'stop', component: page },
      { path: '/chat', name: 'chat', component: page },
      { path: '/verbindungen', name: 'planner', component: page },
      { path: '/fahrt', name: 'journey', component: page },
      { path: '/fahrt/karte', name: 'journeyMap', component: page },
      { path: '/profil', name: 'profile', component: page },
      { path: '/profil/statistik', name: 'stats', component: page },
      { path: '/profil/fahrten', name: 'rides', component: page },
      { path: '/datenschutz', name: 'privacy', component: page },
    ],
  })
}

/** A start with a link to `path` instead of the plain app. */
function startingAt(path: string) {
  const history = createMemoryHistory()
  history.replace(path)
  return makeRouter(history)
}

describe('tabs', () => {
  it('knows which tab a page belongs to', () => {
    expect(['home', 'trip', 'stop'].map(tabOf)).toEqual(['map', 'map', 'map'])
    expect(tabOf('planner')).toBe('planner')
    expect(tabOf('journey')).toBe('journey')
    // the journey on the map
    expect(tabOf('journeyMap')).toBe('journey')
    expect(['profile', 'stats', 'rides'].map(tabOf)).toEqual(['profile', 'profile', 'profile'])
    expect(tabOf('chat')).toBeNull()
    expect(tabOf('privacy')).toBeNull()
    expect(tabOf(undefined)).toBeNull()
  })
})

describe('the tab looked at last', () => {
  beforeEach(() => {
    stored.clear()
    saveJson.mockClear()
  })

  it('starts on the map the first time', async () => {
    const router = makeRouter()
    await restoreTab(router)
    expect(router.currentRoute.value.name).toBeUndefined()
    await router.push('/')
    expect(router.currentRoute.value.name).toBe('home')
  })

  it('opens again at the next start', async () => {
    stored.set(KEY, 'planner')
    const router = makeRouter()
    await restoreTab(router)
    expect(router.currentRoute.value.name).toBe('planner')
  })

  it('opens a profile page as the profile', async () => {
    const first = makeRouter()
    await restoreTab(first)
    await first.push('/profil/statistik')
    expect(stored.get(KEY)).toBe('profile')

    const next = makeRouter()
    await restoreTab(next)
    expect(next.currentRoute.value.fullPath).toBe('/profil')
  })

  it('gives way to a link the app was started with', async () => {
    stored.set(KEY, 'journey')
    const router = startingAt('/trip/abc')
    await restoreTab(router)
    await router.push(router.options.history.location)
    expect(router.currentRoute.value.name).toBe('trip')
    // the map is the tab now
    expect(stored.get(KEY)).toBe('map')
  })

  it('remembers every change of tab, but not pages outside the tabs', async () => {
    const router = makeRouter()
    await restoreTab(router)
    await router.push('/fahrt')
    expect(stored.get(KEY)).toBe('journey')
    await router.push('/chat')
    await router.push('/datenschutz')
    expect(stored.get(KEY)).toBe('journey')
    await router.push('/trip/abc')
    expect(stored.get(KEY)).toBe('map')
  })

  it('writes only when the tab changes', async () => {
    const router = makeRouter()
    await restoreTab(router)
    await router.push('/trip/a')
    await router.push('/trip/b')
    await router.push('/stop/c')
    await router.push('/')
    expect(saveJson).toHaveBeenCalledTimes(1)
  })

  it('ignores an unreadable value', async () => {
    stored.set(KEY, 'settings')
    const router = makeRouter()
    await restoreTab(router)
    expect(router.currentRoute.value.name).toBeUndefined()
  })
})
