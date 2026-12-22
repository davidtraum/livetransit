import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const prefs = new Map<string, string>()
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: prefs.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => void prefs.set(key, value),
  },
}))

const app = (path: string) => readFileSync(new URL(`../app/${path}`, import.meta.url), 'utf8')

function fakeStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial))
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}

/** The system's setting, switchable as while the app runs. */
function fakeSystem(dark: boolean) {
  const listeners: ((e: { matches: boolean }) => void)[] = []
  const query = { matches: dark, addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => void listeners.push(fn) }
  return {
    matchMedia: () => query,
    set(now: boolean) {
      query.matches = now
      for (const fn of listeners) fn({ matches: now })
    },
  }
}

async function start(stored: Record<string, string>, systemDark: boolean) {
  const storage = fakeStorage(stored)
  const system = fakeSystem(systemDark)
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('matchMedia', system.matchMedia)
  vi.resetModules()
  return { storage, system, ...(await import('../app/src/composables/useTheme')) }
}

beforeEach(() => prefs.clear())
afterEach(() => vi.unstubAllGlobals())

describe('theme', () => {
  it('follows the system by default, also when it changes', async () => {
    const { theme, themeChoice, system } = await start({}, false)
    expect(themeChoice.value).toBe('auto')
    expect(theme.value).toBe('light')
    system.set(true)
    expect(theme.value).toBe('dark')
  })

  it('keeps what is picked, whatever the system says', async () => {
    const { theme, setTheme, system, storage, THEME_KEY } = await start({}, false)
    setTheme('dark')
    expect(theme.value).toBe('dark')
    expect(storage.items.get(THEME_KEY)).toBe('dark')
    setTheme('light')
    system.set(true)
    expect(theme.value).toBe('light')
    setTheme('auto')
    expect(theme.value).toBe('dark')
    expect(storage.items.has(THEME_KEY)).toBe(false)
  })

  it('starts with the stored choice and ignores a broken one', async () => {
    expect((await start({ 'livetransit.theme': 'dark' }, false)).theme.value).toBe('dark')
    expect((await start({ 'livetransit.theme': 'pink' }, true)).themeChoice.value).toBe('auto')
  })

  it('takes the choice back after the OS cleared the webview', async () => {
    prefs.set('livetransit.theme', '"dark"')
    const { theme, restoreTheme, storage } = await start({}, false)
    expect(theme.value).toBe('light')
    await restoreTheme()
    expect(theme.value).toBe('dark')
    expect(storage.items.get('livetransit.theme')).toBe('dark')
  })
})

describe('before the first paint', () => {
  const script = app('index.html').match(/<script>([\s\S]*?)<\/script>/)![1]

  it.each([
    [null, false],
    [null, true],
    ['light', true],
    ['dark', false],
    ['pink', true],
  ])('index.html sets the theme the app takes: stored %s, system dark %s', async (stored, systemDark) => {
    const items: Record<string, string> = stored ? { 'livetransit.theme': stored } : {}
    const { theme, THEME_COLOR } = await start(items, systemDark)
    const dataset: Record<string, string> = {}
    let bar = '#ffffff'
    const matchMedia = () => ({ matches: systemDark })
    runInNewContext(script, {
      localStorage: fakeStorage(items),
      matchMedia,
      document: {
        documentElement: { dataset },
        querySelector: (q: string) => (q === 'meta[name="theme-color"]' ? { setAttribute: (_: string, v: string) => (bar = v) } : null),
      },
    })
    expect(dataset.theme).toBe(theme.value)
    expect(bar).toBe(THEME_COLOR[theme.value])
  })
})

describe('colors', () => {
  const css = app('src/styles/main.css')
  const tokens = (selector: string) => {
    const from = css.indexOf(`${selector} {`)
    const block = css.slice(from, css.indexOf('\n}', from))
    return new Map([...block.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2]]))
  }
  const light = tokens(':root')
  const dark = tokens(":root[data-theme='dark']")

  it('only gives tokens a dark value that exist', () => {
    expect(dark.size).toBeGreaterThan(20)
    for (const name of dark.keys()) expect(light.has(name), name).toBe(true)
  })

  it('has the page background of both themes in the Android app too', () => {
    const color = (dir: string) => app(`android/app/src/main/res/${dir}/colors.xml`).match(/name="app_background">([^<]+)</)?.[1].toLowerCase()
    expect(color('values')).toBe(light.get('--surface-soft'))
    expect(color('values-night')).toBe(dark.get('--surface-soft'))
  })
})
