import { DurableObject } from 'cloudflare:workers'
import { liveJourney, type TripsById } from '../../shared/journey'
import { liveCard, liveChangesAt, liveSignature, onDeviceClock, type LiveCard } from '../../shared/live'
import {
  alertWhileLive,
  dueNotes,
  emptyMemory,
  freshNotes,
  journeyOver,
  nextCheck,
  noteTopic,
  NOTIFY,
  remember,
  ridesToLoad,
  type Note,
  type NoteMemory,
  type WatchSync,
  type WatchView,
} from '../../shared/notify'
import type { ChatMessage, TripDetails } from '../../shared/types'
import { authorTag } from './chat'
import { parseServiceAccount, sendLive, sendPush, type LiveMessage, type PushResult, type ServiceAccount } from './fcm'
import { liveWords, notePush, toLocale } from './notifyText'
import { tripBody } from './tracks'

/** What a device's watch keeps: the last sync, and what it was told already. */
interface Stored extends Omit<WatchSync, 'seen' | 'ended'> {
  memory: NoteMemory
  /** the chat this device is subscribed to */
  chatTrip: string | null
  /** server time of the last sync */
  syncedAt: number
  /** iOS: push token of the Live Activity of the journey `key` (from the sync, or from the app's native part) */
  activity: { key: string; token: string } | null
  /** the live card last sent: the same is not sent again */
  liveSent: { key: string; sig: string; title: string; tone: string; done: boolean } | null
  /** iOS: a Live Activity was started by push for the journey `key` at `at`; its token is still to come */
  liveStarted: { key: string; at: number } | null
}

const KEY = 'watch'
/** A device that has not synced for this long is forgotten. */
const FORGET_SECONDS = 3 * 24 * 3600
/** Notifications per look at most; the rest follow at the next one. */
const MAX_NOTES = 3
/** After a sync, look at the live data this soon. */
const AFTER_SYNC_MS = 2000
/** After a failed look, try again this soon. */
const RETRY_MS = 60_000
/** A Live Activity started by push whose token has not come within this time does not count as showing (iOS). */
const START_WAIT_SECONDS = 3 * 60

/** Keys of notes about the journey (forgotten with it), as opposed to the check-in and the chat. */
const journeyKey = (k: string) => !k.startsWith('checkinEnd|') && !k.startsWith('chat|')

export const watchOf = (env: Env, device: string) => env.JOURNEY_WATCHES.get(env.JOURNEY_WATCHES.idFromName(device))
const chatRoom = (env: Env, trip: string) => env.CHAT_ROOMS.get(env.CHAT_ROOMS.idFromName(trip))

/**
 * Notifications of one device (one object per device id): keeps its push
 * target (FID), settings, journey and check-in as the app last sent them, looks at
 * the live data of the journey's vehicles with an alarm (as often as the
 * journey needs, see `nextCheck`) and sends what is due. Chat messages come
 * in from the vehicle's ChatRoom.
 */
export class JourneyWatch extends DurableObject<Env> {
  private async load(): Promise<Stored | null> {
    return (await this.ctx.storage.get<Stored>(KEY)) ?? null
  }

  /** The app's state; `seen` is what it shows right now, `ended` a check-in it ended in the background. */
  async sync(s: WatchSync): Promise<void> {
    const now = Date.now() / 1000
    const prev = await this.load()
    let memory = prev?.memory ?? emptyMemory()
    // another journey: what was told about the old one does not count for it
    if ((prev?.journey?.key ?? null) !== (s.journey?.key ?? null)) memory = { keys: memory.keys.filter((k) => !journeyKey(k)), late: 0 }
    if (s.seen) memory = { keys: [...new Set([...memory.keys, ...s.seen.keys])].slice(-NOTIFY.maxKeys), late: s.seen.late }

    const { seen: _seen, ended, ...rest } = s
    // the Live Activity's token: as the app says, else the one known, as long as it is for this journey
    const key = s.journey?.key ?? null
    const told = s.live?.activity && s.live.activityKey ? { key: s.live.activityKey, token: s.live.activity } : null
    const activity = [told, prev?.activity ?? null].find((a) => a && a.key === key) ?? null
    let state: Stored = {
      ...rest,
      memory,
      chatTrip: prev?.chatTrip ?? null,
      syncedAt: now,
      activity,
      liveSent: prev?.liveSent ?? null,
      liveStarted: prev?.liveStarted?.key === key ? prev.liveStarted : null,
    }

    const sa = parseServiceAccount(this.env.FCM_SERVICE_ACCOUNT)
    if (ended && sa && freshNotes([ended], memory).length) {
      const result = s.topics.checkin ? await this.push(sa, state, ended, now) : 'sent'
      if (result === 'unregistered') return this.forget()
      if (result === 'sent') state = { ...state, memory: remember(state.memory, [ended]) }
    }

    state = { ...state, chatTrip: await this.followChat(state) }
    await this.ctx.storage.put(KEY, state)
    const alarm = await this.ctx.storage.getAlarm()
    const soon = Date.now() + AFTER_SYNC_MS
    if (alarm === null || alarm > soon) await this.ctx.storage.setAlarm(soon)
  }

  /** No more notifications for this device. */
  async forget(): Promise<void> {
    const s = await this.load()
    if (s?.chatTrip) await chatRoom(this.env, s.chatTrip).unsubscribe(s.device).catch((e: unknown) => console.error(e))
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
  }

  /**
   * iOS: the push token of the Live Activity of journey `key`, from the app's
   * native part (also for one started by push, while the app is not running).
   * False if the device has no such journey.
   */
  async liveToken(key: string, token: string): Promise<boolean> {
    const s = await this.load()
    if (!s || s.journey?.key !== key) return false
    if (s.activity?.key === key && s.activity.token === token) return true
    // the current card goes to the new token right away
    await this.ctx.storage.put(KEY, { ...s, activity: { key, token }, liveSent: null, liveStarted: null } satisfies Stored)
    await this.ctx.storage.setAlarm(Date.now() + AFTER_SYNC_MS)
    return true
  }

  /** A message in the chat of a vehicle this device was checked in to (not its own). */
  async chat(trip: string, message: ChatMessage): Promise<void> {
    const s = await this.load()
    const sa = parseServiceAccount(this.env.FCM_SERVICE_ACCOUNT)
    if (!s || !sa || !s.topics.chat || s.checkin?.tripId !== trip) return
    const note: Note = { kind: 'chat', tripId: trip, line: s.checkin.line, name: message.name, text: message.text }
    if ((await this.push(sa, s, note, Date.now() / 1000)) === 'unregistered') await this.forget()
  }

  async alarm(): Promise<void> {
    try {
      await this.look()
    } catch (e) {
      console.error('journey watch', e)
      await this.ctx.storage.setAlarm(Date.now() + RETRY_MS)
    }
  }

  /** Looks at the live data, sends what is due and sets the next alarm. */
  private async look(): Promise<void> {
    const s = await this.load()
    if (!s) return
    const now = Date.now() / 1000
    if (now - s.syncedAt > FORGET_SECONDS) return this.forget()
    const sa = parseServiceAccount(this.env.FCM_SERVICE_ACCOUNT)
    if (!sa) return

    // over or not goes by the live data: a delay that grew since the last sync keeps the journey on
    const loaded = s.journey ? liveJourney(s.journey.journey, await this.trips(ridesToLoad(s.journey.journey, now))) : null
    const watched = s.journey && loaded && !journeyOver(loaded, s.journey.tail, now) ? s.journey : null
    const live = watched ? loaded : null
    const view: WatchView = { journey: live, tail: watched?.tail ?? null, incomplete: watched?.incomplete ?? false, checkin: s.checkin, now }

    // the journey live in a notification that stays: then only what breaks it comes on its own
    const card = watched && live && this.liveOn(s, now) ? this.card(s, live, now) : null

    // notes of switched-off topics count as told, so switching one on does not bring up old news;
    // so do the ones the live notification shows
    const quiet = (n: Note) => !s.topics[noteTopic(n)] || (card !== null && !alertWhileLive(n))
    const fresh = freshNotes(dueNotes(view), s.memory)
    const told: Note[] = fresh.filter(quiet)
    for (const n of fresh.filter((n) => !quiet(n)).slice(0, MAX_NOTES)) {
      const result = await this.push(sa, s, n, now)
      if (result === 'unregistered') return this.forget()
      // a failed one is tried again at the next look, while it is still due
      if (result === 'sent') told.push(n)
    }
    const memory = remember(s.memory, told)

    const ended = s.checkin && now >= s.checkin.deadline
    let state: Stored = { ...s, journey: watched, checkin: ended ? null : s.checkin, memory }
    if (ended) state.chatTrip = await this.followChat(state)
    state = await this.showLive(sa, state, card, now)
    if (!state.fid) return this.forget()
    await this.ctx.storage.put(KEY, state)

    let at = nextCheck({ ...view, checkin: state.checkin }, memory)
    if (card && live && watched) {
      // the card changes by itself at known moments (departures, arrivals …), and with the live data every minute
      const changes = liveChangesAt({ journey: live, tail: watched.tail, incomplete: watched.incomplete, checkedIn: s.checkin?.tripId ?? null, now })
      at = Math.max(now + 5, Math.min(at ?? Infinity, now + NOTIFY.pollSeconds, changes ?? Infinity))
    } else if (watched && live && this.liveOn(s, now)) {
      // not live yet: look again when it starts
      const changes = liveChangesAt({ journey: live, tail: watched.tail, incomplete: watched.incomplete, checkedIn: s.checkin?.tripId ?? null, now })
      if (changes !== null) at = Math.max(now + 5, Math.min(at ?? Infinity, changes))
    }
    // more of the same look's notes are waiting: soon
    const waiting = fresh.length > told.length
    if (at !== null || waiting) await this.ctx.storage.setAlarm(Math.min(at ?? Infinity, waiting ? now + 15 : Infinity) * 1000)
  }

  /** Whether the device shows the journey live: switched on and able to (on iOS: a Live Activity with a token, or one being started). */
  private liveOn(s: Stored, now: number): boolean {
    if (!s.topics.live || !s.live || !s.journey) return false
    if (s.platform === 'android') return true
    const key = s.journey.key
    if (s.activity?.key === key) return true
    if (!s.live.start) return false
    return !s.liveStarted || s.liveStarted.key !== key || now - s.liveStarted.at < START_WAIT_SECONDS
  }

  /** The live card of the journey right now, in the device's language (server clock); null outside its window. */
  private card(s: Stored, journey: NonNullable<WatchView['journey']>, now: number): LiveCard | null {
    const w = s.journey
    if (!w) return null
    const input = { key: w.key, journey, tail: w.tail, incomplete: w.incomplete, toLabel: w.toLabel, checkedIn: s.checkin?.tripId ?? null, now }
    return liveCard(input, liveWords(toLocale(s.locale), s.timeZone))
  }

  /**
   * Sends the live card when it shows something new, starts the Live Activity
   * on iOS where it is not running yet, and puts away the card of a journey
   * that is gone. Returns the state with what was sent; without `fid` when the
   * device is no longer reachable at all.
   */
  private async showLive(sa: ServiceAccount, s: Stored, card: LiveCard | null, now: number): Promise<Stored> {
    let { liveSent, liveStarted, activity } = s
    const offset = s.live?.offset ?? 0
    const token = (key: string) => (activity?.key === key ? activity.token : null)

    // gone (over, ended, another journey): put away, unless it ended by itself
    if (liveSent && (!card || card.key !== liveSent.key)) {
      const to = token(liveSent.key)
      if (!liveSent.done && (s.platform === 'android' || to)) {
        const result = await sendLive(sa, s.fid, s.platform, { kind: 'end', key: liveSent.key, card: null }, to)
        if (result === 'unregistered' && s.platform === 'android') return { ...s, fid: '' }
      }
      liveSent = null
    }
    if (!card) return { ...s, liveSent, liveStarted, activity }

    const sig = liveSignature(card)
    if (liveSent?.sig === sig) return { ...s, liveSent, liveStarted, activity }
    const shown = onDeviceClock(card, offset)
    const done = card.tone === 'done'
    const to = token(card.key)
    let message: LiveMessage
    if (s.platform === 'ios' && !to) {
      // no Live Activity known: start one (once, and not just to say it has arrived), its token comes through POST /api/watch/live
      if (!s.live?.start || liveStarted?.key === card.key || done) return { ...s, liveSent, liveStarted, activity }
      message = { kind: 'show', card: shown, start: true, important: true }
    } else if (s.platform === 'ios' && done) {
      // arrived: the Live Activity ends, the last state stays a little
      message = { kind: 'end', key: card.key, card: shown }
    } else {
      message = { kind: 'show', card: shown, start: false, important: liveSent?.title !== card.title || liveSent?.tone !== card.tone }
    }
    const result = await sendLive(sa, s.fid, s.platform, message, message.kind === 'show' && message.start ? s.live!.start : to)
    if (result === 'unregistered') {
      // Android: the app is gone; iOS: the Live Activity (or the token to start one) is
      if (s.platform === 'android') return { ...s, fid: '' }
      if (to) activity = null
      else liveStarted = { key: card.key, at: 0 }
      return { ...s, liveSent: null, liveStarted, activity }
    }
    if (result !== 'sent') return { ...s, liveSent, liveStarted, activity }
    if (message.kind === 'show' && message.start) liveStarted = { key: card.key, at: now }
    return { ...s, liveSent: { key: card.key, sig, title: card.title, tone: card.tone, done }, liveStarted, activity }
  }

  /** Live data of the journey's vehicles; a vehicle whose data cannot be loaded keeps the times the app sent. */
  private async trips(ids: readonly string[]): Promise<TripsById> {
    const out: Record<string, TripDetails> = {}
    await Promise.all(
      ids.map(async (id) => {
        try {
          out[id] = JSON.parse((await tripBody(id, this.env, this.ctx)).body) as TripDetails
        } catch (e) {
          console.warn(`journey watch trip ${id}`, e instanceof Error ? e.message : e)
        }
      }),
    )
    return out
  }

  /** Subscribes to the chat of the vehicle checked in to (with the chat switched on), leaves any other; returns the one followed. */
  private async followChat(s: Stored): Promise<string | null> {
    const wanted = s.topics.chat && s.checkin ? s.checkin.tripId : null
    try {
      if (s.chatTrip && s.chatTrip !== wanted) await chatRoom(this.env, s.chatTrip).unsubscribe(s.device)
      // also when already subscribed: the check-in may run longer now
      if (wanted && s.checkin) await chatRoom(this.env, wanted).subscribe(s.device, await authorTag(wanted, s.device), s.checkin.deadline + 600)
      return wanted
    } catch (e) {
      console.error('journey watch chat', e)
      return s.chatTrip
    }
  }

  private push(sa: ServiceAccount, s: Stored, n: Note, now: number): Promise<PushResult> {
    const text = notePush(n, { locale: toLocale(s.locale), timeZone: s.timeZone, now, goal: s.journey?.toLabel ?? '' })
    return sendPush(sa, s.fid, s.platform, text)
  }
}
