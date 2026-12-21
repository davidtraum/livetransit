import { App as CapApp } from '@capacitor/app'
import { Capacitor, type PluginListenerHandle } from '@capacitor/core'
import { liveCard, liveSignature, onDeviceClock, type LiveCard, type LiveWords } from '@shared/live'
import type { LiveTarget } from '@shared/notify'
import { computed, shallowRef, watch } from 'vue'
import type { Router } from 'vue-router'
import { t } from '@/i18n'
import { apiUrl } from '@/lib/api'
import { formatDuration, formatTime, serverNow } from '@/lib/clock'
import { deviceId } from '@/lib/device'
import { LIVE_URL, LiveJourney, type LiveStatus } from '@/lib/liveJourney'
import { checkin } from './useCheckin'
import { activeJourney, currentJourney, journeyDataAt, journeyNow, journeyRestored } from './useJourney'

/*
 * The journey live in a notification that stays, in the apps: on Android an
 * ongoing notification, on iOS a Live Activity (Lock Screen, Dynamic Island).
 * While the app runs it brings the card up to date itself (shared/live.ts,
 * the same as the server works out); while it does not, the server sends it
 * (journeyWatch.ts). This tells the server how the device shows it (`liveTarget`):
 * then the server sends single notifications only when the journey breaks.
 */

export const liveAvailable = Capacitor.isNativePlatform()

/** What the device can do and allows; null until asked. */
export const liveStatus = shallowRef<LiveStatus | null>(null)

/** Whether the user wants it (topic on, notifications allowed where needed): set by useNotifications. */
const wanted = shallowRef<() => boolean>(() => false)

const words: LiveWords = {
  t: (key, params) => t(key, params ?? {}),
  time: (epoch) => formatTime(epoch),
  duration: formatDuration,
}

/** Server clock minus device clock, seconds. */
const clockOffset = () => serverNow() - Date.now() / 1000

/** The card of the journey right now, in the app's language (server clock); null when there is nothing to show. */
export const liveNow = computed<LiveCard | null>(() => {
  const s = liveStatus.value
  const a = activeJourney.value
  const j = currentJourney.value
  if (!s?.supported || !s.enabled || !wanted.value() || !a || !j) return null
  const input = { key: a.key, journey: j, tail: a.tail, incomplete: a.incomplete, toLabel: a.toLabel, checkedIn: checkin.value?.tripId ?? null, now: journeyNow.value }
  return liveCard(input, words)
})

/** How this device shows the journey live, for the server; null when it does not. */
export function liveTarget(): LiveTarget | null {
  const s = liveStatus.value
  if (!s?.supported || !s.enabled || !wanted.value()) return null
  return { offset: clockOffset(), activity: s.activity?.token ?? null, activityKey: s.activity?.key ?? null, start: s.start }
}

/** Changes the server has to hear about. */
export const liveTargetKey = computed(() => {
  const s = liveStatus.value
  if (!s?.supported || !s.enabled || !wanted.value()) return null
  return `${s.start ?? ''}|${s.activity?.key ?? ''}|${s.activity?.token ?? ''}`
})

const noStatus: LiveStatus = { supported: false, enabled: false, start: null, activity: null }

/** After a start, the live data of the journey gets this long to come before the card shows without it. */
const WAIT_FOR_DATA_MS = 15_000

/**
 * Keeps the live notification in step with the journey and opens the journey
 * when it is tapped (call once at start in the apps, with what says whether
 * the user wants it); returns a function that stops it.
 */
export function startLiveJourney(router: Router, isWanted: () => boolean): () => void {
  if (!liveAvailable) return () => undefined
  wanted.value = isWanted
  const handles: Promise<PluginListenerHandle>[] = []
  const started = Date.now()
  let shown: string | null = null
  let cleared = false

  const refresh = () =>
    LiveJourney.status()
      .then((s) => void (liveStatus.value = s))
      .catch(() => void (liveStatus.value = noStatus))
  void LiveJourney.configure({ api: apiUrl('/api/watch/live'), device: deviceId() }).catch(() => undefined)
  void refresh()

  handles.push(LiveJourney.addListener('token', (e) => void (liveStatus.value = { ...(liveStatus.value ?? noStatus), activity: e })))
  handles.push(LiveJourney.addListener('startToken', (e) => void (liveStatus.value = { ...(liveStatus.value ?? noStatus), start: e.token })))

  // tapped: to the journey
  const open = (url: string | undefined) => {
    if (url?.startsWith(LIVE_URL)) void router.push({ name: 'journey' })
  }
  handles.push(CapApp.addListener('appUrlOpen', (e) => open(e.url)))
  void CapApp.getLaunchUrl()
    .then((r) => open(r?.url))
    .catch(() => undefined)

  // shows the card whenever it says something new; none (any more): away with it, also with one left from before.
  // Not before the journey and what the device can do are known, nor (for a little while) before its live data
  // came: what the server showed meanwhile stays until then.
  const stopShow = watch(
    [liveNow, journeyRestored, liveStatus],
    ([card, restored, status]) => {
      if (!restored || !status) return
      if (card && journeyDataAt.value === null && Date.now() - started < WAIT_FOR_DATA_MS) return
      if (card) {
        const sig = liveSignature(card)
        if (sig === shown) return
        shown = sig
        const channel = { name: t('notify.topics.live'), description: t('notify.topics.liveHint') }
        void LiveJourney.show({ card: onDeviceClock(card, clockOffset()), channel }).catch((e: unknown) => console.warn('live journey', e))
      } else if (shown !== null || !cleared) {
        shown = null
        cleared = true
        void LiveJourney.end({}).catch(() => undefined)
      }
    },
    { immediate: true },
  )

  // allowed or forbidden in the system settings in the meantime
  const onVisible = () => document.visibilityState === 'visible' && void refresh()
  document.addEventListener('visibilitychange', onVisible)

  return () => {
    stopShow()
    document.removeEventListener('visibilitychange', onVisible)
    handles.forEach((h) => void h.then((x) => x.remove()))
    wanted.value = () => false
  }
}
