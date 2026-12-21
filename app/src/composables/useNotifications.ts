import { FirebaseMessaging, Importance } from '@capacitor-firebase/messaging'
import { Capacitor, type PermissionState, type PluginListenerHandle } from '@capacitor/core'
import { ALL_TOPICS, dueNotes, emptyMemory, NOTE_TOPICS, remember, type CheckinEndNote, type NoteTopic, type NoteTopics, type WatchSync } from '@shared/notify'
import { ref, watch } from 'vue'
import type { Router } from 'vue-router'
import { currentLocale, t } from '@/i18n'
import { sendWatch, stopWatch } from '@/lib/api'
import { serverNow } from '@/lib/clock'
import { deviceId } from '@/lib/device'
import { loadJson, saveJson } from '@/lib/storage'
import { checkin, checkinEnded } from './useCheckin'
import { activeJourney, currentJourney, journeyViewOpen } from './useJourney'
import { liveTarget, liveTargetKey, startLiveJourney } from './useLiveJourney'
import { toast } from './useToast'

/*
 * Notifications in the native apps, also while the app is closed: the app
 * registers with Firebase Cloud Messaging and hands the server its push
 * target, settings, journey and check-in whenever they change and when it
 * goes to the background. The server (a JourneyWatch per device) looks at the
 * live data from then on and sends what is due: changes to the journey, when
 * to set off and change, the end of the check-in, chat messages on board.
 * What the journey page shows when the app goes away counts as seen, so the
 * same news does not come again as a notification. Nothing of this on the web.
 */

const PREFS_KEY = 'livetransit.notify'
/** changes within this time go to the server together */
const SYNC_DELAY_MS = 1500
/** a failed sync is tried again after this long */
const RETRY_MS = 30_000

interface Prefs {
  topics: NoteTopics
  /** the permission was asked for once (when the first journey or check-in started) */
  asked: boolean
}

export const notifyAvailable = Capacitor.isNativePlatform()

export type NotifyPermission = 'granted' | 'denied' | 'prompt' | 'unknown'
export const notifyPermission = ref<NotifyPermission>('unknown')
export const notifyTopics = ref<NoteTopics>({ ...ALL_TOPICS })
/** null: not known yet; false: the server sends no notifications (not set up there) */
export const notifyServer = ref<boolean | null>(null)
/** registering for notifications did not work (no Google Play services, no Firebase set up in the build, …) */
export const notifyFailed = ref(false)

let asked = false
/** Firebase Installation ID: where the server sends the pushes */
let fid: string | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let retryTimer: ReturnType<typeof setTimeout> | undefined
let running: Promise<void> | null = null
/** another sync was asked for while one was running */
let pending: { seen: boolean } | null = null
/** the server may hold this device's state (from this run or an earlier one): switching everything off has to tell it */
let onServer = true

const anyTopic = () => NOTE_TOPICS.some((k) => notifyTopics.value[k])
const toPermission = (p: PermissionState): NotifyPermission => (p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'prompt')

function savePrefs() {
  saveJson(PREFS_KEY, { topics: notifyTopics.value, asked } satisfies Prefs)
}

/* ---- what goes to the server ---- */

/** The state for the server; `seen`: the journey is on screen, so what it shows needs no notification. */
function payload(seen: boolean, ended: WatchSync['ended'] = null): WatchSync | null {
  if (!fid) return null
  const a = activeJourney.value
  const c = checkin.value
  const watched = c ? { tripId: c.tripId, line: c.line, alightName: c.alightName, startedAt: c.startedAt, deadline: c.deadline } : null
  // the journey with the latest live data: the server keeps those times while it cannot load any itself
  const journey = currentJourney.value ?? a?.journey ?? null
  const view = { journey, tail: a?.tail ?? null, incomplete: a?.incomplete ?? false, checkin: watched, now: serverNow() }
  return {
    device: deviceId(),
    fid,
    platform: Capacitor.getPlatform() === 'ios' ? 'ios' : 'android',
    locale: currentLocale(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin',
    topics: { ...notifyTopics.value },
    journey: a && journey ? { key: a.key, journey, tail: a.tail, incomplete: a.incomplete, toLabel: a.toLabel } : null,
    checkin: watched,
    seen: seen && a ? remember(emptyMemory(), dueNotes(view)) : null,
    ended,
    live: liveTarget(),
  }
}

/** What the journey page shows right now counts as seen: it is open and the app in front. */
const journeyOnScreen = () => journeyViewOpen.value && document.visibilityState === 'visible'

async function sync(seen: boolean, ended: WatchSync['ended'] = null): Promise<void> {
  if (notifyPermission.value !== 'granted' || !fid) return
  try {
    if (!anyTopic()) {
      if (onServer) await stopWatch(deviceId())
      onServer = false
      return
    }
    const body = payload(seen, ended)
    if (!body) return
    const { push } = await sendWatch(body)
    notifyServer.value = push
    onServer = push
  } catch {
    // offline for a moment: try again a little later
    clearTimeout(retryTimer)
    retryTimer = setTimeout(() => scheduleSync(), RETRY_MS)
  }
}

/** Sends the state now; one at a time, a request meanwhile follows right after. */
function syncNow(seen = journeyOnScreen(), ended: WatchSync['ended'] = null): Promise<void> {
  clearTimeout(timer)
  if (running && !ended) {
    pending = { seen: seen || (pending?.seen ?? false) }
    return running
  }
  const run = (running = sync(seen, ended).finally(() => {
    if (running === run) running = null
    const next = pending
    pending = null
    if (next) void syncNow(next.seen)
  }))
  return run
}

function scheduleSync() {
  clearTimeout(timer)
  timer = setTimeout(() => void syncNow(), SYNC_DELAY_MS)
}

/* ---- permission and registration ---- */

/** One Android channel per topic, so each can also be switched off in the system settings; names in the app language. */
async function createChannels() {
  if (Capacitor.getPlatform() !== 'android') return
  const importance: Record<NoteTopic, Importance> = {
    // the journey live: quiet, it stays and changes all the time
    live: Importance.Low,
    changes: Importance.High,
    transfers: Importance.High,
    checkin: Importance.Default,
    chat: Importance.Default,
  }
  await Promise.all(
    NOTE_TOPICS.map((topic) =>
      FirebaseMessaging.createChannel({
        id: topic,
        name: t(`notify.topics.${topic}`),
        description: t(`notify.topics.${topic}Hint`),
        importance: importance[topic],
        vibration: topic !== 'live',
      }),
    ),
  )
}

async function register() {
  try {
    await createChannels()
    // the FID comes with the `registered` event
    await FirebaseMessaging.register()
    notifyFailed.value = false
  } catch (e) {
    console.warn('notifications', e)
    notifyFailed.value = true
  }
}

/** Asks for the permission (the system dialog); true if notifications may come. */
export async function requestNotifications(): Promise<boolean> {
  if (!notifyAvailable) return false
  asked = true
  savePrefs()
  try {
    notifyPermission.value = toPermission((await FirebaseMessaging.requestPermissions()).receive)
  } catch {
    notifyPermission.value = 'denied'
  }
  if (notifyPermission.value === 'granted') await register()
  return notifyPermission.value === 'granted'
}

/** Switches one kind of notification on or off. */
export function setNotifyTopic(topic: NoteTopic, on: boolean) {
  notifyTopics.value = { ...notifyTopics.value, [topic]: on }
  savePrefs()
}

/* ---- start ---- */

const isRoute = (v: unknown): v is '/journey' | '/chat' => v === '/journey' || v === '/chat'

/** Sets everything up (call once at start in the apps); returns a function that stops it. */
export function startNotifications(router: Router): () => void {
  if (!notifyAvailable) return () => undefined
  const handles: Promise<PluginListenerHandle>[] = []
  const stops: (() => void)[] = []
  let stopped = false

  // tapped: to the journey, or the chat on board
  handles.push(
    FirebaseMessaging.addListener('notificationActionPerformed', (e) => {
      const route = (e.notification.data as Record<string, unknown> | undefined)?.route
      if (isRoute(route)) void router.push(route)
    }),
  )
  // came in while the app is in front (not shown by the system): a short word, unless the page shows it anyway
  handles.push(
    FirebaseMessaging.addListener('notificationReceived', (e) => {
      const kind = (e.notification.data as Record<string, unknown> | undefined)?.kind
      if (kind === 'chat' || kind === 'checkinEnd' || journeyViewOpen.value || !e.notification.title) return
      toast(e.notification.title, 4500)
    }),
  )
  handles.push(
    FirebaseMessaging.addListener('registered', (e) => {
      if (!e.installationId) return
      const changed = fid !== e.installationId
      fid = e.installationId
      if (changed) void syncNow()
    }),
  )

  void (async () => {
    const prefs = await loadJson<Partial<Prefs> | null>(PREFS_KEY, null)
    if (stopped) return
    asked = prefs?.asked === true
    if (prefs?.topics) notifyTopics.value = Object.fromEntries(NOTE_TOPICS.map((k) => [k, prefs.topics![k] !== false])) as NoteTopics
    try {
      notifyPermission.value = toPermission((await FirebaseMessaging.checkPermissions()).receive)
    } catch {
      notifyPermission.value = 'unknown'
    }
    if (notifyPermission.value === 'granted') await register()
    if (stopped) return

    // what the server needs to know; the end of the check-in moves with every delay, the server needs it only roughly
    // (going to the background sends the exact one)
    const checkinKey = () => {
      const c = checkin.value
      return c ? `${c.tripId}|${c.alightIndex}|${c.startedAt}|${Math.round(c.deadline / 300)}` : null
    }
    stops.push(watch([activeJourney, checkinKey, notifyTopics, currentLocale, liveTargetKey], () => scheduleSync()))
    // the journey live in a notification that stays: on iOS a Live Activity, which needs no permission for notifications
    stops.push(startLiveJourney(router, () => notifyTopics.value.live && (Capacitor.getPlatform() === 'ios' || notifyPermission.value === 'granted')))
    // the channel names follow the app language
    stops.push(watch(currentLocale, () => notifyPermission.value === 'granted' && void createChannels().catch(() => undefined)))
    // the first journey or check-in: the moment to ask for the permission
    stops.push(
      watch(
        () => !!activeJourney.value || !!checkin.value,
        (busy) => busy && !asked && notifyPermission.value === 'prompt' && void requestNotifications(),
        { immediate: true },
      ),
    )
    // a check-in that ends in the background (GPS at the stop, another device): told right away
    stops.push(
      watch(checkinEnded, (e) => {
        if (!e || document.visibilityState === 'visible' || e.reason === 'user' || e.reason === 'replaced') return
        void syncNow(false, { kind: 'checkinEnd', ...e, reason: e.reason as CheckinEndNote })
      }),
    )
  })()

  // going to the background: the server takes over; what the journey page showed until now counts as seen
  const onVisibility = () => {
    void syncNow(journeyViewOpen.value)
    // allowed in the system settings in the meantime
    if (document.visibilityState === 'visible' && notifyPermission.value !== 'granted') {
      void FirebaseMessaging.checkPermissions()
        .then(async ({ receive }) => {
          const was = notifyPermission.value
          notifyPermission.value = toPermission(receive)
          if (was !== 'granted' && notifyPermission.value === 'granted') await register()
        })
        .catch(() => undefined)
    }
  }
  document.addEventListener('visibilitychange', onVisibility)

  return () => {
    stopped = true
    clearTimeout(timer)
    clearTimeout(retryTimer)
    document.removeEventListener('visibilitychange', onVisibility)
    stops.forEach((s) => s())
    handles.forEach((h) => void h.then((x) => x.remove()))
  }
}
