import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { LiveCard } from '@shared/live'

/*
 * The native part of the live notification (useLiveJourney.ts), in the apps
 * themselves: Android draws an ongoing notification (LiveJourneyPlugin.java,
 * LiveNotification.java), iOS a Live Activity (LiveJourneyPlugin.swift and the
 * widget extension LiveJourney). Not on the web.
 */

export interface LiveStatus {
  /** the device can show it (iOS 16.2 and later) */
  supported: boolean
  /** the user allows it (iOS: Live Activities on for the app; Android: the channel is not blocked) */
  enabled: boolean
  /** iOS 17.2 and later: the token to start a Live Activity by push */
  start: string | null
  /** iOS: the push token of the running Live Activity, and its journey */
  activity: { key: string; token: string } | null
}

export interface LiveJourneyPlugin {
  /** Where the native part reaches the server: on iOS it sends the Live Activity's token itself (POST /api/watch/live). */
  configure(options: { api: string; device: string }): Promise<void>
  status(): Promise<LiveStatus>
  /** Shows the card or brings it up to date (times on the device clock); a card of another journey replaces the old one. */
  show(options: { card: LiveCard; channel: { name: string; description: string } }): Promise<void>
  /** Puts the card of journey `key` away, or any card without a key. */
  end(options: { key?: string }): Promise<void>
  /** iOS: a Live Activity has (a new) push token */
  addListener(event: 'token', listener: (e: { key: string; token: string }) => void): Promise<PluginListenerHandle>
  /** iOS 17.2 and later: the token to start one by push */
  addListener(event: 'startToken', listener: (e: { token: string }) => void): Promise<PluginListenerHandle>
}

export const LiveJourney = registerPlugin<LiveJourneyPlugin>('LiveJourney')

/** Where a tap on the live notification leads (bahnpilot://journey). */
export const LIVE_URL = 'bahnpilot://journey'
