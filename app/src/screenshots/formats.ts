/**
 * The store screenshots: what each one shows and the formats they are made in.
 * Read by the generator page and by scripts/screenshots/export.mjs (plain Node,
 * so nothing is imported here).
 */

/** The screenshots in the order of the store listing; the headline is `screenshots.<id>`. */
export const SCENES = ['find', 'chat', 'live', 'gps'] as const
export type SceneId = (typeof SCENES)[number]

export const isScene = (v: unknown): v is SceneId => SCENES.includes(v as SceneId)

export type Store = 'apple' | 'google'

/** What a format's screenshots are drawn in: a phone or a tablet of the store's own kind. */
export type DeviceKind = 'iphone' | 'ipad' | 'android-phone' | 'android-tablet'

export interface Format {
  id: string
  store: Store
  device: DeviceKind
  label: string
  /** size of the image the store wants, in pixels */
  width: number
  height: number
  /** pixels per CSS pixel: the frame is laid out in width / scale × height / scale */
  scale: number
  /** the app inside the device: its CSS viewport, safe areas and corner radius */
  screen: { width: number; height: number; top: number; bottom: number; radius: number }
  /** width of the device's frame around the screen, in screen pixels */
  bezel: number
}

/**
 * Sizes the stores ask for (December 2026): App Store Connect takes 6.9" iPhone
 * and 13" iPad screenshots and scales them down for smaller devices; Google Play
 * wants 9:16 phone screenshots of at least 1080 px for promotion, tablets optional.
 */
export const FORMATS: Format[] = [
  {
    id: 'iphone-6.9',
    store: 'apple',
    device: 'iphone',
    label: 'iPhone 6,9"',
    width: 1320,
    height: 2868,
    scale: 3,
    screen: { width: 440, height: 956, top: 62, bottom: 34, radius: 62 },
    bezel: 14,
  },
  {
    id: 'ipad-13',
    store: 'apple',
    device: 'ipad',
    label: 'iPad 13"',
    width: 2064,
    height: 2752,
    scale: 2,
    screen: { width: 1032, height: 1376, top: 24, bottom: 20, radius: 18 },
    bezel: 22,
  },
  {
    id: 'android-phone',
    store: 'google',
    device: 'android-phone',
    label: 'Android Phone',
    width: 1080,
    height: 1920,
    scale: 2.5,
    screen: { width: 412, height: 915, top: 40, bottom: 24, radius: 34 },
    bezel: 11,
  },
  {
    id: 'android-tablet',
    store: 'google',
    device: 'android-tablet',
    label: 'Android Tablet 10"',
    width: 1600,
    height: 2560,
    scale: 2,
    screen: { width: 800, height: 1280, top: 28, bottom: 20, radius: 18 },
    bezel: 20,
  },
]

export const formatById = (id: string | null): Format => FORMATS.find((f) => f.id === id) ?? FORMATS[0]
