import { CHAT, cleanName, cleanText } from '../../shared/chat'
import type { ChatFeed, ChatMessage } from '../../shared/types'

/**
 * Attempts per key (a sender) within a sliding window. Every attempt counts,
 * also the ones that get turned down: each costs a check with Jev.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>()

  constructor(
    private minGap: number = CHAT.minGapSeconds,
    private burst: number = CHAT.burst,
    private window: number = CHAT.windowSeconds,
    private maxKeys = 10_000,
  ) {}

  /** Counts an attempt and returns 0, or returns the seconds to wait (and counts nothing). */
  take(key: string, now: number): number {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.window)
    const last = recent.at(-1)
    if (last !== undefined && now - last < this.minGap) return Math.ceil(this.minGap - (now - last))
    if (recent.length >= this.burst) return Math.max(1, Math.ceil(this.window - (now - recent[0])))
    recent.push(now)
    this.hits.delete(key) // re-insert: insertion order = recency, oldest keys go first
    this.hits.set(key, recent)
    if (this.hits.size > this.maxKeys) this.prune(now)
    return 0
  }

  private prune(now: number) {
    for (const [k, times] of this.hits) if (now - (times.at(-1) ?? 0) >= this.window) this.hits.delete(k)
    for (const k of this.hits.keys()) {
      if (this.hits.size <= this.maxKeys) break
      this.hits.delete(k)
    }
  }
}

/** What a chat keeps in storage. */
export interface SavedChat {
  seq: number
  messages: ChatMessage[]
}

/** The messages of one vehicle's chat, newest last. Pure; the Durable Object stores it. */
export class ChatLog {
  private seq: number
  private messages: ChatMessage[]

  constructor(saved?: SavedChat | null) {
    this.seq = saved?.seq ?? 0
    this.messages = saved?.messages?.slice(-CHAT.keep) ?? []
  }

  /** `sender` adds picture and level of a signed-in sender. */
  add(author: string, name: string, text: string, now: number, sender: { picture?: string | null; level?: number } = {}): ChatMessage {
    const message: ChatMessage = { seq: ++this.seq, author, name, text, time: Math.round(now) }
    if (sender.level !== undefined) {
      message.picture = sender.picture ?? null
      message.level = sender.level
    }
    this.messages.push(message)
    if (this.messages.length > CHAT.keep) this.messages.splice(0, this.messages.length - CHAT.keep)
    return message
  }

  /** Messages newer than `after` (all kept ones for 0). */
  since(trip: string, after: number): ChatFeed {
    return { trip, messages: this.messages.filter((m) => m.seq > after), latest: this.seq }
  }

  toJSON(): SavedChat {
    return { seq: this.seq, messages: this.messages }
  }
}

/**
 * Public tag of a sender in one chat: tells others which messages come from the
 * same person, without giving away the device id (it would let anybody end
 * that device's check-in) and without linking the person across vehicles.
 */
export async function authorTag(trip: string, device: string): Promise<string> {
  const data = new TextEncoder().encode(`livetransit-chat\n${trip}\n${device}`)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(hash.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('')
}

const DEVICE = /^[A-Za-z0-9-]{8,64}$/
const validTrip = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 300
const validDevice = (v: unknown): v is string => typeof v === 'string' && DEVICE.test(v)

export interface ChatPost {
  trip: string
  device: string
  /** null when the request has none: a signed-in sender writes under the name of their account */
  name: string | null
  text: string
}

/** Validates a POST /api/chat body (name and text tidied up); null if unusable. */
export function parseChatPost(body: unknown): ChatPost | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const name = b.name === undefined || b.name === null ? null : cleanName(b.name)
  const text = cleanText(b.text)
  if (!validTrip(b.trip) || !validDevice(b.device) || !text) return null
  if (name === null && b.name !== undefined && b.name !== null) return null
  return { trip: b.trip, device: b.device, name, text }
}

/** Validates a POST /api/chat/name body; null if unusable. */
export function parseNameCheck(body: unknown): { device: string; name: string } | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const name = cleanName(b.name)
  if (!validDevice(b.device) || !name) return null
  return { device: b.device, name }
}

/** `after` query parameter: a message number, 0 for everything. */
export function parseAfter(value: string | null): number | null {
  if (value === null || value === '') return 0
  if (!/^\d{1,9}$/.test(value)) return null
  return Number(value)
}
