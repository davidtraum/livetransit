import { LOCALES, type Locale } from '@/i18n/detect'
import { installApi, installClock, installMemoryStorage, ME, type ChatLine } from './mock'
import { isScene, type SceneId } from './formats'
import { scene } from './scene'

/*
 * The app in screenshot mode (shot.html, only served by the dev server): the
 * real app with the recorded data instead of the server, set up to show one
 * scene. ?scene=find|chat|live|gps&lang=de|en|pl|it&top=…&bottom=… (safe areas).
 * Light, whatever the system says; &theme=dark shows it dark.
 */

const params = new URLSearchParams(location.search)
const sceneParam = params.get('scene')
const sceneId: SceneId = isScene(sceneParam) ? sceneParam : 'find'
const lang: Locale = LOCALES.includes(params.get('lang') as Locale) ? (params.get('lang') as Locale) : 'de'
const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
const safeTop = Number(params.get('top') ?? 0)
const safeBottom = Number(params.get('bottom') ?? 0)

const { trip, boardIndex, alightIndex } = scene.hero

/** Capacitor Preferences keeps its values in localStorage on the web, under this prefix. */
const pref = (key: string, value: unknown) => [`CapacitorStorage.${key}`, JSON.stringify(value)]

/** Where the map looks: the city for finding your train, closer to the train you are on otherwise. */
const VIEW: Record<SceneId, { zoom: number; onHero: boolean }> = {
  find: { zoom: 13.3, onHero: false },
  chat: { zoom: 14.6, onHero: true },
  live: { zoom: 14, onHero: true },
  gps: { zoom: 15.2, onHero: true },
}

const ROUTE: Record<SceneId, string> = {
  find: '/',
  chat: '/chat',
  live: '/journey',
  gps: `/trip/${encodeURIComponent(trip.id)}`,
}

/** the station the train has just left (it was checked in on two stations before) */
function heroStop() {
  const s = trip.stops[boardIndex + 2] ?? trip.stops[boardIndex]
  return [s.lon, s.lat]
}

installMemoryStorage(
  Object.fromEntries([
    ['livetransit.language', lang],
    pref('livetransit.language', lang),
    ['livetransit.theme', theme],
    pref('livetransit.theme', theme),
    pref('livetransit.onboarding', 99),
    ['livetransit.view', JSON.stringify({ center: VIEW[sceneId].onHero ? heroStop() : scene.center, zoom: VIEW[sceneId].zoom })],
    pref('livetransit.chat.room', { trip: trip.id, author: ME, read: 99 }),
  ]),
)
installClock(scene.time)
history.replaceState(null, '', `${location.pathname}${location.search}#${ROUTE[sceneId]}`)

const style = document.createElement('style')
style.textContent = `
  :root:root { --safe-top: ${safeTop}px; --safe-bottom: ${safeBottom}px; }
  /* messages such as "check-in resumed" would only be in the way */
  .toast-slot { display: none !important; }
`
document.head.append(style)

const { t } = await import('@/i18n')
const { saveJson } = await import('@/lib/storage')
saveJson('livetransit.chat.name', t('screenshots.me'))

const person = (p: 'a' | 'b' | 'c') => t(`onboarding.chat.people.${p}`)
const said = (m: string) => t(`onboarding.chat.messages.${m}`)
// the chat of the onboarding, now on the real train
const chat: ChatLine[] = [
  { author: 'a', name: person('a'), text: said('stuck'), level: 7, ago: 460 },
  { author: 'b', name: person('b'), text: said('reason'), level: 3, ago: 380 },
  { author: 'c', name: person('c'), text: said('connection'), ago: 230 },
  { author: null, name: t('screenshots.me'), text: said('mine'), ago: 140 },
  { author: 'b', name: person('b'), text: said('reply'), level: 3, ago: 50 },
]
installApi(scene, chat)

// on board the train: on a journey with a connection at the end, checked in, sharing the position
if (sceneId !== 'find') {
  const { journeyOf, rideOnTrip } = await import('@shared/journey')
  const { followJourney } = await import('@/composables/useJourney')
  const { startCheckin } = await import('@/composables/useCheckin')
  const legs = [scene.hero, scene.connection].flatMap((r) => (r ? [rideOnTrip(r.trip, r.boardIndex, r.alightIndex)] : []))
  followJourney(journeyOf(legs), { fromLabel: legs[0].from.name, toLabel: legs[legs.length - 1].to.name })
  await startCheckin(trip, alightIndex, boardIndex)
}
if (sceneId === 'gps') {
  const { following } = await import('@/composables/useTrip')
  following.value = true
}

await import('../main')
