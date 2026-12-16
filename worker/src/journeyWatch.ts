import { DurableObject } from 'cloudflare:workers'
import { liveJourney, type TripsById } from '../../shared/journey'
import {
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
import { parseServiceAccount, sendPush, type PushResult, type ServiceAccount } from './fcm'
import { notePush, toLocale } from './notifyText'
import { tripBody } from './tracks'

/** What a device's watch keeps: the last sync, and what it was told already. */
interface Stored extends Omit<WatchSync, 'seen' | 'ended'> {
  memory: NoteMemory
  /** the chat this device is subscribed to */
  chatTrip: string | null
  /** server time of the last sync */
  syncedAt: number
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
    let state: Stored = { ...rest, memory, chatTrip: prev?.chatTrip ?? null, syncedAt: now }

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

    // notes of switched-off topics count as told, so switching one on does not bring up old news
    const fresh = freshNotes(dueNotes(view), s.memory)
    const told: Note[] = fresh.filter((n) => !s.topics[noteTopic(n)])
    for (const n of fresh.filter((n) => s.topics[noteTopic(n)]).slice(0, MAX_NOTES)) {
      const result = await this.push(sa, s, n, now)
      if (result === 'unregistered') return this.forget()
      // a failed one is tried again at the next look, while it is still due
      if (result === 'sent') told.push(n)
    }
    const memory = remember(s.memory, told)

    const ended = s.checkin && now >= s.checkin.deadline
    const state: Stored = { ...s, journey: watched, checkin: ended ? null : s.checkin, memory }
    if (ended) state.chatTrip = await this.followChat(state)
    await this.ctx.storage.put(KEY, state)

    const at = nextCheck({ ...view, checkin: state.checkin }, memory)
    // more of the same look's notes are waiting: soon
    const waiting = fresh.length > told.length
    if (at !== null || waiting) await this.ctx.storage.setAlarm(Math.min(at ?? Infinity, waiting ? now + 15 : Infinity) * 1000)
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
