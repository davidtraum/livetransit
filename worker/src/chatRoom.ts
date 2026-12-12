import { DurableObject } from 'cloudflare:workers'
import { CHAT } from '../../shared/chat'
import type { ChatFeed, ChatField, ChatMessage } from '../../shared/types'
import { ChatLog, RateLimiter, type SavedChat } from './chat'
import { jevAsk, moderate, ModerationUnavailable } from './moderation'

export type PostResult =
  | { ok: true; message: ChatMessage }
  | { ok: false; reason: 'rejected'; fields: ChatField[] }
  | { ok: false; reason: 'rate-limited'; retryAfter: number }
  | { ok: false; reason: 'unavailable' }

const KEY = 'chat'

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

  /** Checks name and message with Jev and posts the message if neither is offensive. */
  async post(p: { trip: string; author: string; name: string; text: string }): Promise<PostResult> {
    const retryAfter = this.limiter.take(p.author, Date.now() / 1000)
    if (retryAfter > 0) return { ok: false, reason: 'rate-limited', retryAfter }

    let rejected: ChatField[]
    try {
      rejected = await moderate(jevAsk(this.env.TYPESAFE_API_KEY), { name: p.name, text: p.text })
    } catch (e) {
      if (!(e instanceof ModerationUnavailable)) throw e
      console.error('chat moderation unavailable:', e.message, e.cause ?? '')
      return { ok: false, reason: 'unavailable' }
    }
    if (rejected.length) return { ok: false, reason: 'rejected', fields: rejected }

    const log = await this.chat()
    const message = log.add(p.author, p.name, p.text, Date.now() / 1000)
    await this.ctx.storage.put(KEY, log.toJSON())
    await this.ctx.storage.setAlarm(Date.now() + CHAT.idleSeconds * 1000)
    return { ok: true, message }
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll()
    this.log = new ChatLog()
  }
}
