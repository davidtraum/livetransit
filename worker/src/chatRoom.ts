import { DurableObject } from 'cloudflare:workers'
import { CHAT } from '../../shared/chat'
import type { ChatFeed, ChatField, ChatMessage } from '../../shared/types'
import { ChatLog, RateLimiter, type SavedChat } from './chat'
import { watchOf } from './journeyWatch'
import { jevAsk, moderate } from './moderation'

export type PostResult =
  | { ok: true; message: ChatMessage }
  | { ok: false; reason: 'rejected'; fields: ChatField[] }
  | { ok: false; reason: 'rate-limited'; retryAfter: number }

const KEY = 'chat'
/** devices to tell about new messages (see JourneyWatch) */
const SUBS = 'subs'
const MAX_SUBS = 500

/** A device that wants to hear of new messages: its author tag here (its own messages are not told), until when. */
interface Subscriber {
  author: string
  until: number
}

/**
 * The chat of one vehicle (one object per trip id). Keeps the last 100
 * messages in storage, so they survive the object being evicted, and forgets
 * everything a day after the last message: by then the ride is long over.
 */
export class ChatRoom extends DurableObject<Env> {
  private log: ChatLog | null = null
  private limiter = new RateLimiter()

  /** The messages, read from storage on first use. */
  private async chat(): Promise<ChatLog> {
    if (!this.log) {
      const saved = await this.ctx.storage.get<SavedChat>(KEY)
      // a request that came in at the same time may have been quicker
      this.log ??= new ChatLog(saved)
    }
    return this.log
  }

  async feed(trip: string, after: number): Promise<ChatFeed> {
    return (await this.chat()).since(trip, after)
  }

  /** Checks name and message with Jev and posts the message unless Jev finds one of them offensive. */
  async post(p: { trip: string; author: string; name: string; text: string; picture?: string | null; level?: number }): Promise<PostResult> {
    const retryAfter = this.limiter.take(p.author, Date.now() / 1000)
    if (retryAfter > 0) return { ok: false, reason: 'rate-limited', retryAfter }

    const rejected: ChatField[] = await moderate(jevAsk(this.env.TYPESAFE_API_KEY), { name: p.name, text: p.text })
    if (rejected.length) return { ok: false, reason: 'rejected', fields: rejected }

    const log = await this.chat()
    const message = log.add(p.author, p.name, p.text, Date.now() / 1000, { picture: p.picture, level: p.level })
    await this.ctx.storage.put(KEY, log.toJSON())
    await this.ctx.storage.setAlarm(Date.now() + CHAT.idleSeconds * 1000)
    this.ctx.waitUntil(this.tell(p.trip, message).catch((e: unknown) => console.error(e)))
    return { ok: true, message }
  }

  /** A device checked in here wants a notification for every message of the others, until `until` (server time). */
  async subscribe(device: string, author: string, until: number): Promise<void> {
    const subs = await this.subscribers()
    subs[device] = { author, until }
    await this.ctx.storage.put(SUBS, Object.fromEntries(Object.entries(subs).slice(-MAX_SUBS)))
    // forgotten with the chat, also when nobody ever writes
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + CHAT.idleSeconds * 1000)
  }

  async unsubscribe(device: string): Promise<void> {
    const subs = await this.subscribers()
    if (!(device in subs)) return
    delete subs[device]
    await this.ctx.storage.put(SUBS, subs)
  }

  /** Subscribers still wanting to hear, by device. */
  private async subscribers(): Promise<Record<string, Subscriber>> {
    const now = Date.now() / 1000
    const subs = (await this.ctx.storage.get<Record<string, Subscriber>>(SUBS)) ?? {}
    return Object.fromEntries(Object.entries(subs).filter(([, s]) => s.until > now))
  }

  /** Tells every subscriber but the author about a new message. */
  private async tell(trip: string, message: ChatMessage): Promise<void> {
    const subs = Object.entries(await this.subscribers()).filter(([, s]) => s.author !== message.author)
    await Promise.all(subs.map(([device]) => watchOf(this.env, device).chat(trip, message).catch((e: unknown) => console.error(e))))
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll()
    this.log = new ChatLog()
  }
}
