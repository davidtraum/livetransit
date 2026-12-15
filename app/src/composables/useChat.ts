import { CHAT, cleanName, cleanText } from '@shared/chat'
import type { ChatMessage } from '@shared/types'
import { computed, ref, shallowRef, watch } from 'vue'
import { ApiError, checkChatName, fetchChat, sendChatMessage } from '@/lib/api'
import { deviceId } from '@/lib/device'
import { loadJson, saveJson } from '@/lib/storage'
import { account, checkSession, refreshAccount } from './useAccount'
import { checkin } from './useCheckin'

/*
 * Chat among the people checked in on the same vehicle: while checked in, you
 * are in the chat of that vehicle. Signed in, you write with the name, picture
 * and level of your account. Otherwise the display name is asked for once,
 * checked by the server (Jev) and kept with Capacitor Preferences. Every
 * message is checked as well; offensive names and messages are turned down.
 */

const NAME_KEY = 'livetransit.chat.name'
/** tag and read position in the current chat, so a reload keeps both */
const ROOM_KEY = 'livetransit.chat.room'
/** new messages are fetched this often while the chat is on screen … */
const OPEN_MS = 3000
/** … and this often while it is not (for the unread count) */
const CLOSED_MS = 15_000

interface RoomState {
  trip: string
  author: string | null
  read: number
}

/** The display name; null until one has been chosen (and accepted by the server). */
export const chatName = ref<string | null>(null)
/** false until the stored name has been read */
export const chatReady = ref(false)
/** Messages of the chat of the vehicle you are checked in to, oldest first. */
export const chatMessages = shallowRef<ChatMessage[]>([])
/** This device's tag in the current chat (from the first message it sends): marks your own messages. */
export const myAuthor = ref<string | null>(null)
/** Author tags of the people sharing their GPS position on the vehicle right now; null: not known (older server). */
export const chatGps = shallowRef<ReadonlySet<string> | null>(null)
/** The chat is on screen: fetches more often and counts everything as read. */
export const chatOpen = ref(false)
const readSeq = ref(0)

/** Messages from others that came in since the chat was last on screen. */
export const chatUnread = computed(
  () => chatMessages.value.filter((m) => m.seq > readSeq.value && m.author !== myAuthor.value).length,
)

/** trip id of the chat we are in */
let room: string | null = null
/** newest message number the server has told us about */
let latest = 0
let timer: ReturnType<typeof setTimeout> | undefined
/** bumped on every room change, so late answers for the old chat are dropped */
let generation = 0
/** generation of the fetch running right now, -1 = none */
let pollingGen = -1

/** Reads the stored display name (call once at start). */
export async function loadChat(): Promise<void> {
  chatName.value = cleanName(await loadJson<string | null>(NAME_KEY, null))
  chatReady.value = true
}

export type NameResult = 'ok' | 'invalid' | 'rejected' | 'rate-limited' | 'failed'

/** Has the server check the name with Jev and keeps it if it is accepted. */
export async function chooseName(raw: string): Promise<NameResult> {
  const name = cleanName(raw)
  if (!name) return 'invalid'
  try {
    const accepted = await checkChatName(deviceId(), name)
    chatName.value = accepted
    saveJson(NAME_KEY, accepted)
    return 'ok'
  } catch (e) {
    return failure(e)
  }
}

export type SendResult =
  | 'sent'
  | 'invalid'
  | 'rejected'
  | 'name-rejected'
  | 'profile-name-rejected'
  | 'no-profile-name'
  | 'rate-limited'
  | 'failed'

/** Sends a message to everyone checked in on the vehicle; the server checks it (and the name) first. */
export async function sendMessage(raw: string): Promise<SendResult> {
  const trip = room
  const signedIn = !!account.value
  // signed in, the server takes the name from the account
  const name = signedIn ? undefined : chatName.value
  if (!trip || (!signedIn && !name)) return 'failed'
  const text = cleanText(raw)
  if (!text) return 'invalid'
  const gen = generation
  try {
    const message = await sendChatMessage({ trip, device: deviceId(), name: name ?? undefined, text })
    if (gen !== generation) return 'sent'
    myAuthor.value = message.author
    // `latest` stays: messages of others sent just before ours still have to be fetched
    merge([message])
    saveRoom()
    return 'sent'
  } catch (e) {
    if (checkSession(e)) return 'failed'
    if (e instanceof ApiError && e.status === 409) return 'no-profile-name'
    if (e instanceof ApiError && e.status === 422 && e.fields.includes('name')) {
      if (signedIn) {
        void refreshAccount()
        return 'profile-name-rejected'
      }
      // a name accepted earlier that does not pass any more: ask for a new one
      chatName.value = null
      saveJson(NAME_KEY, null)
      return 'name-rejected'
    }
    return failure(e)
  }
}

function failure(e: unknown): 'rejected' | 'rate-limited' | 'failed' {
  if (!(e instanceof ApiError)) return 'failed'
  if (e.status === 422) return 'rejected'
  if (e.status === 429) return 'rate-limited'
  return 'failed'
}

/* ---- following the chat of the vehicle you are checked in to ---- */

watch(() => checkin.value?.tripId ?? null, (trip) => void enterRoom(trip), { immediate: true })

watch(chatOpen, (open) => {
  if (!open) return
  markRead()
  schedule(generation, 0)
})

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && room) schedule(generation, 0)
  })
}

async function enterRoom(trip: string | null) {
  const gen = ++generation
  clearTimeout(timer)
  // nothing fetches or sends until the saved state of the new chat is back
  room = null
  latest = 0
  chatMessages.value = []
  myAuthor.value = null
  chatGps.value = null
  readSeq.value = 0
  if (!trip) return
  const saved = await loadJson<RoomState | null>(ROOM_KEY, null)
  if (gen !== generation) return
  if (saved?.trip === trip) {
    myAuthor.value = saved.author
    readSeq.value = saved.read
  }
  room = trip
  void poll(gen)
}

async function poll(gen: number) {
  if (gen !== generation || !room || pollingGen === gen) return
  if (document.visibilityState === 'hidden') return schedule(gen)
  pollingGen = gen
  try {
    const feed = await fetchChat(room, latest)
    if (gen !== generation) return
    if (feed.latest < latest) {
      // the chat was cleared on the server (a day without messages): start over
      latest = 0
      chatMessages.value = []
    }
    merge(feed.messages)
    latest = Math.max(latest, feed.latest)
    chatGps.value = feed.gps ? new Set(feed.gps) : null
  } catch {
    // offline for a moment (tunnel): the next round tries again
  } finally {
    if (pollingGen === gen) pollingGen = -1
  }
  schedule(gen)
}

function schedule(gen: number, ms = chatOpen.value ? OPEN_MS : CLOSED_MS) {
  if (gen !== generation || !room) return
  clearTimeout(timer)
  timer = setTimeout(() => void poll(gen), ms)
}

function merge(incoming: ChatMessage[]) {
  if (incoming.length === 0) return
  const bySeq = new Map(chatMessages.value.map((m) => [m.seq, m]))
  for (const m of incoming) bySeq.set(m.seq, m)
  chatMessages.value = [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-CHAT.keep)
  if (chatOpen.value) markRead()
}

function markRead() {
  const newest = chatMessages.value.at(-1)?.seq ?? 0
  if (newest <= readSeq.value) return
  readSeq.value = newest
  saveRoom()
}

function saveRoom() {
  if (room) saveJson(ROOM_KEY, { trip: room, author: myAuthor.value, read: readSeq.value } satisfies RoomState)
}
