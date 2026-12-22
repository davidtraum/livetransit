import { computed, ref, watch } from 'vue'
import { loadJson, saveJson } from '@/lib/storage'

/**
 * Light or dark: follows the system's setting unless one is picked in the settings.
 * The colors are CSS tokens (styles/main.css, `data-theme` on <html>), the map's are in lib/mapStyle.ts.
 */

export type Theme = 'light' | 'dark'

/** A theme picked in the settings, or 'auto' for the system's. */
export type ThemeChoice = Theme | 'auto'

export const THEME_CHOICES: readonly ThemeChoice[] = ['auto', 'light', 'dark']

/** Also read by the script in index.html, which sets the theme before the first paint. */
export const THEME_KEY = 'livetransit.theme'

/** Browser and system bars around the app; as in index.html. */
export const THEME_COLOR: Record<Theme, string> = { light: '#ffffff', dark: '#1c1f23' }

const isChoice = (v: unknown): v is ThemeChoice => THEME_CHOICES.includes(v as ThemeChoice)

export const resolveTheme = (choice: ThemeChoice, systemDark: boolean): Theme =>
  choice === 'auto' ? (systemDark ? 'dark' : 'light') : choice

/** Read synchronously, so the app starts in the right colors; also kept with Capacitor Preferences. */
function storedChoice(): ThemeChoice {
  try {
    const v = typeof localStorage === 'undefined' ? null : localStorage.getItem(THEME_KEY)
    return isChoice(v) ? v : 'auto'
  } catch {
    return 'auto'
  }
}

/** What is picked in the settings. */
export const themeChoice = ref<ThemeChoice>(storedChoice())

const systemQuery = typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-color-scheme: dark)')
const systemDark = ref(systemQuery?.matches ?? false)
systemQuery?.addEventListener('change', (e) => (systemDark.value = e.matches))

/** What the app looks like right now. */
export const theme = computed<Theme>(() => resolveTheme(themeChoice.value, systemDark.value))

watch(
  theme,
  (now) => {
    if (typeof document === 'undefined') return
    document.documentElement.dataset.theme = now
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[now])
  },
  { immediate: true, flush: 'sync' },
)

/** Switches right away and remembers the choice. */
export function setTheme(choice: ThemeChoice) {
  themeChoice.value = choice
  try {
    if (choice === 'auto') localStorage.removeItem(THEME_KEY)
    else localStorage.setItem(THEME_KEY, choice)
  } catch {
    /* private mode */
  }
  saveJson(THEME_KEY, choice)
}

/** The OS may wipe a webview's localStorage: takes the choice back from Preferences (call once at start). */
export async function restoreTheme(): Promise<void> {
  const saved = await loadJson<unknown>(THEME_KEY, null)
  if (isChoice(saved) && saved !== themeChoice.value && storedChoice() === 'auto') setTheme(saved)
}
