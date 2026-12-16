import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHAT, charCount, cleanName, cleanText } from '../shared/chat'
import type { ChatFeed, ChatMessage } from '../shared/types'
import { authorTag, ChatLog, parseAfter, parseChatPost, parseNameCheck, RateLimiter } from '../worker/src/chat'
import { ChatRoom } from '../worker/src/chatRoom'
import worker from '../worker/src/index'
import { moderate, REJECT_FROM, type Ask } from '../worker/src/moderation'

describe('chat rules', () => {
  it('tidies names and turns down unusable ones', () => {
    expect(cleanName('  Anna  ')).toBe('Anna')
    expect(cleanName('Max   Muster\nmann')).toBe('Max Muster mann')
    expect(cleanName('Zoë')).toBe('Zoë')
    expect(cleanName('R2')).toBe('R2')
    expect(cleanName('A')).toBeNull()
    expect(cleanName('x'.repeat(CHAT.maxName + 1))).toBeNull()
    expect(cleanName('!!!')).toBeNull()
    expect(cleanName(42)).toBeNull()
    expect(cleanName(null)).toBeNull()
  })

  it('removes invisible characters that could disguise a name', () => {
    // zero-width space and a right-to-left override
    expect(cleanName('Bo​b‮')).toBe('Bob')
    expect(cleanName('​​')).toBeNull()
  })

  it('tidies messages into one line of at most 300 characters', () => {
    expect(cleanText('  Hallo\n\nzusammen!  ')).toBe('Hallo zusammen!')
    expect(cleanText('   ')).toBeNull()
    expect(cleanText('a'.repeat(CHAT.maxText))).toHaveLength(CHAT.maxText)
    expect(cleanText('a'.repeat(CHAT.maxText + 1))).toBeNull()
    expect(cleanText(undefined)).toBeNull()
  })

  it('counts an emoji as one character', () => {
    expect(charCount('🚆🚆')).toBe(2)
    expect(cleanText('🚆'.repeat(CHAT.maxText))).not.toBeNull()
  })
})

describe('RateLimiter', () => {
  it('keeps attempts apart and caps them per window', () => {
    const limiter = new RateLimiter(2, 3, 60)
    expect(limiter.take('a', 100)).toBe(0)
    expect(limiter.take('a', 101)).toBe(1)
    expect(limiter.take('b', 101)).toBe(0)
    expect(limiter.take('a', 102)).toBe(0)
    expect(limiter.take('a', 104)).toBe(0)
    // fourth attempt within the minute: wait until the first one is a minute old
    expect(limiter.take('a', 106)).toBe(54)
    expect(limiter.take('a', 160)).toBe(0)
  })
})

describe('ChatLog', () => {
  it('numbers messages and hands out the ones after a given number', () => {
    const log = new ChatLog()
    log.add('aa', 'Anna', 'Hallo', 1000.4)
    log.add('bb', 'Ben', 'Moin', 1001)
    expect(log.since('t', 0)).toEqual({
      trip: 't',
      latest: 2,
      messages: [
        { seq: 1, author: 'aa', name: 'Anna', text: 'Hallo', time: 1000 },
        { seq: 2, author: 'bb', name: 'Ben', text: 'Moin', time: 1001 },
      ],
    })
    expect(log.since('t', 1).messages.map((m) => m.seq)).toEqual([2])
    expect(log.since('t', 2)).toEqual({ trip: 't', latest: 2, messages: [] })
  })

  it('keeps the last 100 messages and carries on counting after a restore', () => {
    const log = new ChatLog()
    for (let i = 0; i < CHAT.keep + 5; i++) log.add('aa', 'Anna', `#${i}`, 1000 + i)
    const feed = log.since('t', 0)
    expect(feed.messages).toHaveLength(CHAT.keep)
    expect(feed.messages[0].seq).toBe(6)
    expect(feed.latest).toBe(CHAT.keep + 5)

    const restored = new ChatLog(JSON.parse(JSON.stringify(log)))
    expect(restored.add('bb', 'Ben', 'weiter', 2000).seq).toBe(CHAT.keep + 6)
  })
})

describe('chat request parsing', () => {
  const device = 'device-0001'

  it('accepts and tidies a message', () => {
    expect(parseChatPost({ trip: 't1', device, name: ' Anna ', text: ' Hallo  du ' })).toEqual({
      trip: 't1',
      device,
      name: 'Anna',
      text: 'Hallo du',
    })
  })

  it('turns down broken messages', () => {
    expect(parseChatPost({ trip: 't1', device, name: 'Anna', text: '' })).toBeNull()
    expect(parseChatPost({ trip: 't1', device, name: 'A', text: 'Hallo' })).toBeNull()
    expect(parseChatPost({ trip: 't1', device: 'x', name: 'Anna', text: 'Hallo' })).toBeNull()
    expect(parseChatPost({ trip: '', device, name: 'Anna', text: 'Hallo' })).toBeNull()
    expect(parseChatPost('Hallo')).toBeNull()
    expect(parseNameCheck({ device, name: 'Anna' })).toEqual({ device, name: 'Anna' })
    expect(parseNameCheck({ device, name: '' })).toBeNull()
  })

  it('reads the after parameter', () => {
    expect(parseAfter(null)).toBe(0)
    expect(parseAfter('17')).toBe(17)
    expect(parseAfter('-1')).toBeNull()
    expect(parseAfter('1e3')).toBeNull()
  })
})

describe('authorTag', () => {
  it('is stable per device and chat, differs between chats and hides the device id', async () => {
    const a = await authorTag('trip-1', 'device-0001')
    expect(a).toMatch(/^[0-9a-f]{16}$/)
    expect(await authorTag('trip-1', 'device-0001')).toBe(a)
    expect(await authorTag('trip-2', 'device-0001')).not.toBe(a)
    expect(await authorTag('trip-1', 'device-0002')).not.toBe(a)
    expect(a).not.toContain('device')
  })
})

describe('moderate', () => {
  /** Jev stand-in: "offensive" for anything containing a word from the list. */
  const BAD = /arschloch|idiot/i
  const fake = (seen: { state: Record<string, string>; questions: string[] }[] = []): Ask => async (state, questions) => {
    seen.push({ state, questions: Object.keys(questions) })
    const answers: Record<string, number> = {}
    if (questions.name) answers.name = BAD.test(state.displayName) ? 0.96 : 0.02
    if (questions.text) answers.text = BAD.test(state.message ?? '') ? 0.91 : 0.04
    return answers
  }

  it('asks about name and message in one request', async () => {
    const seen: { state: Record<string, string>; questions: string[] }[] = []
    expect(await moderate(fake(seen), { name: 'Anna', text: 'Wer hat noch Verspätung?' })).toEqual([])
    expect(seen).toHaveLength(1)
    expect(seen[0].questions).toEqual(['name', 'text'])
    expect(seen[0].state).toMatchObject({ displayName: 'Anna', message: 'Wer hat noch Verspätung?' })
  })

  it('asks only about the name when there is no message', async () => {
    const seen: { state: Record<string, string>; questions: string[] }[] = []
    expect(await moderate(fake(seen), { name: 'Anna' })).toEqual([])
    expect(seen[0].questions).toEqual(['name'])
    expect(seen[0].state.message).toBeUndefined()
  })

  it('names what is offensive', async () => {
    expect(await moderate(fake(), { name: 'Anna', text: 'Du Idiot' })).toEqual(['text'])
    expect(await moderate(fake(), { name: 'Arschloch', text: 'Hallo' })).toEqual(['name'])
    expect(await moderate(fake(), { name: 'Arschloch', text: 'Du Idiot' })).toEqual(['name', 'text'])
    expect(await moderate(fake(), { name: 'Arschloch' })).toEqual(['name'])
  })

  it('turns down from the threshold on', async () => {
    const at = (p: number): Ask => async () => ({ name: p, text: p })
    expect(await moderate(at(REJECT_FROM), { name: 'x', text: 'y' })).toEqual(['name', 'text'])
    expect(await moderate(at(REJECT_FROM - 0.01), { name: 'x', text: 'y' })).toEqual([])
  })

  it('lets everything through without a client, on errors and on odd answers', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await moderate(null, { name: 'Arschloch', text: 'Du Idiot' })).toEqual([])
    expect(await moderate(async () => Promise.reject(new Error('down')), { name: 'Arschloch', text: 'Du Idiot' })).toEqual([])
    expect(await moderate(async () => ({}), { name: 'Anna' })).toEqual([])
    expect(await moderate(async () => ({ name: Number.NaN }), { name: 'Anna' })).toEqual([])
    expect(await moderate(async () => ({ name: 1.5 }), { name: 'Anna' })).toEqual([])
    // a usable verdict on one field still counts
    expect(await moderate(async () => ({ name: 0.9 }), { name: 'Arschloch', text: 'Hi' })).toEqual(['name'])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

/* ---- the chat API end to end, with the TypeSafe API faked at the fetch level ---- */

interface TypeSafeCall {
  url: string
  headers: Headers
  body: { model: string; state: Record<string, string>; questions: Record<string, { type: string; instructions: string }> }
}

describe('chat API', () => {
  const BAD = /arschloch|idiot/i
  let calls: TypeSafeCall[] = []
  let typesafeStatus = 200

  const fakeTypeSafe = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input)
    const body = JSON.parse(String(init?.body)) as TypeSafeCall['body']
    calls.push({ url, headers: new Headers(init?.headers), body })
    if (typesafeStatus !== 200) {
      return new Response(JSON.stringify({ error: 'nope' }), { status: typesafeStatus, headers: { 'content-type': 'application/json' } })
    }
    const answers: Record<string, { type: 'noul'; noul: number }> = {}
    if (body.questions.name) answers.name = { type: 'noul', noul: BAD.test(body.state.displayName) ? 0.97 : 0.03 }
    if (body.questions.text) answers.text = { type: 'noul', noul: BAD.test(body.state.message) ? 0.95 : 0.02 }
    return Response.json({ model: 'jev-1.13.0', answers, usage: { input_tokens: 150, output_tokens: 2 } })
  }

  /** In-memory stand-in for a Durable Object's state. */
  function fakeState() {
    const data = new Map<string, unknown>()
    const state = {
      data,
      alarm: null as number | null,
      storage: {
        get: async (k: string) => structuredClone(data.get(k)),
        put: async (k: string, v: unknown) => void data.set(k, structuredClone(v)),
        setAlarm: async (t: number) => void (state.alarm = t),
        getAlarm: async () => state.alarm,
        deleteAll: async () => data.clear(),
      },
      waitUntil: () => undefined,
    }
    return state
  }

  /** devices sharing their GPS position, per trip */
  const sharing = new Map<string, string[]>()
  const rooms = new Map<string, ChatRoom>()
  const states = new Map<string, ReturnType<typeof fakeState>>()
  const env = {
    UPSTREAM_BASE: 'https://upstream.test',
    USER_AGENT: 'test',
    TYPESAFE_API_KEY: 'ts-test-key',
    CHECKIN_HUB: {
      idFromName: () => 'global',
      get: () => ({ sharing: async (trip: string) => sharing.get(trip) ?? [] }),
    },
    CHAT_ROOMS: {
      idFromName: (name: string) => name,
      get: (id: string) => {
        let room = rooms.get(id)
        if (!room) {
          const state = fakeState()
          states.set(id, state)
          room = new ChatRoom(state as unknown as DurableObjectState, env)
          rooms.set(id, room)
        }
        return room
      },
    },
  } as unknown as Env & { TYPESAFE_API_KEY?: string }
  const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext
  const call = (path: string, init?: RequestInit) =>
    worker.fetch(new Request(`https://api.test${path}`, init) as Parameters<typeof worker.fetch>[0], env, ctx)
  const post = (path: string, body: unknown) =>
    call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const feed = async (trip: string, after = 0) => (await (await call(`/api/chat?trip=${trip}&after=${after}`)).json()) as ChatFeed

  let devices = 0
  /** a fresh device each time: the rate limits are per device */
  const nextDevice = () => `device-${String(++devices).padStart(4, '0')}`

  beforeEach(() => {
    calls = []
    typesafeStatus = 200
    env.TYPESAFE_API_KEY = 'ts-test-key'
    vi.stubGlobal('fetch', fakeTypeSafe)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('accepts a clean name and turns down an offensive one', async () => {
    const ok = await post('/api/chat/name', { device: nextDevice(), name: '  Anna ' })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ ok: true, name: 'Anna' })

    const bad = await post('/api/chat/name', { device: nextDevice(), name: 'Arschloch' })
    expect(bad.status).toBe(422)
    expect(await bad.json()).toEqual({ error: 'rejected', fields: ['name'] })

    expect((await post('/api/chat/name', { device: nextDevice(), name: 'A' })).status).toBe(400)
    expect(calls).toHaveLength(2)
  })

  it('asks Jev through the TypeSafe API', async () => {
    await post('/api/chat', { trip: 'trip-wire', device: nextDevice(), name: 'Anna', text: 'Hallo' })
    expect(calls).toHaveLength(1)
    const [c] = calls
    expect(c.url).toBe('https://api.typesafe.ai/v1/systemone')
    expect(c.headers.get('authorization')).toBe('Bearer ts-test-key')
    expect(c.body.model).toBe('jev-latest')
    expect(c.body.state).toMatchObject({ displayName: 'Anna', message: 'Hallo' })
    expect(c.body.questions.name.type).toBe('noul')
    expect(c.body.questions.text.type).toBe('noul')
    expect(c.body.questions.text.instructions).toMatch(/offensive/i)
  })

  it('posts clean messages for everybody in the chat', async () => {
    const device = nextDevice()
    const res = await post('/api/chat', { trip: 'trip-ok', device, name: 'Anna', text: '  Wer sitzt auch im Bordbistro? ' })
    expect(res.status).toBe(200)
    const { message } = (await res.json()) as { message: ChatMessage }
    expect(message).toMatchObject({ seq: 1, name: 'Anna', text: 'Wer sitzt auch im Bordbistro?' })
    expect(message.author).toBe(await authorTag('trip-ok', device))

    const all = await feed('trip-ok')
    expect(all.latest).toBe(1)
    expect(all.messages).toEqual([message])
    expect(JSON.stringify(all)).not.toContain(device)
    expect(await feed('trip-ok', 1)).toEqual({ trip: 'trip-ok', latest: 1, messages: [], gps: [] })
    // stored, and forgotten a day after the last message
    expect(states.get('trip-ok')?.data.get('chat')).toMatchObject({ seq: 1 })
    expect(states.get('trip-ok')?.alarm).toBeGreaterThan(Date.now() + (CHAT.idleSeconds - 60) * 1000)
  })

  it('tells who in the chat shares their GPS position, without device ids', async () => {
    const onBoard = nextDevice()
    const noGps = nextDevice()
    sharing.set('trip-gps', [onBoard])
    await post('/api/chat', { trip: 'trip-gps', device: onBoard, name: 'Anna', text: 'Bin im Zug' })
    await post('/api/chat', { trip: 'trip-gps', device: noGps, name: 'Jonas', text: 'Ich auch' })
    const all = await feed('trip-gps')
    expect(all.gps).toEqual([await authorTag('trip-gps', onBoard)])
    expect(all.gps).not.toContain(await authorTag('trip-gps', noGps))
    expect(JSON.stringify(all)).not.toContain(onBoard)
  })

  it('turns down offensive messages and names, and posts nothing', async () => {
    const text = await post('/api/chat', { trip: 'trip-bad', device: nextDevice(), name: 'Anna', text: 'Du Idiot' })
    expect(text.status).toBe(422)
    expect(await text.json()).toEqual({ error: 'rejected', fields: ['text'] })

    const name = await post('/api/chat', { trip: 'trip-bad', device: nextDevice(), name: 'Arschloch', text: 'Hallo' })
    expect(name.status).toBe(422)
    expect(await name.json()).toEqual({ error: 'rejected', fields: ['name'] })

    expect((await feed('trip-bad')).messages).toEqual([])
  })

  it('slows down senders who post too fast', async () => {
    const device = nextDevice()
    expect((await post('/api/chat', { trip: 'trip-fast', device, name: 'Anna', text: 'eins' })).status).toBe(200)
    const res = await post('/api/chat', { trip: 'trip-fast', device, name: 'Anna', text: 'zwei' })
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
    // somebody else is not held up
    expect((await post('/api/chat', { trip: 'trip-fast', device: nextDevice(), name: 'Ben', text: 'drei' })).status).toBe(200)
    expect(calls).toHaveLength(2)
  })

  it('lets everything through when Jev cannot be asked', async () => {
    env.TYPESAFE_API_KEY = undefined
    expect((await post('/api/chat', { trip: 'trip-off', device: nextDevice(), name: 'Anna', text: 'Du Idiot' })).status).toBe(200)
    expect(await (await post('/api/chat/name', { device: nextDevice(), name: 'Arschloch' })).json()).toEqual({ ok: true, name: 'Arschloch' })
    expect(calls).toHaveLength(0)

    // wrong key: no retry
    env.TYPESAFE_API_KEY = 'ts-wrong-key'
    typesafeStatus = 401
    expect((await post('/api/chat', { trip: 'trip-off', device: nextDevice(), name: 'Ben', text: 'Hallo' })).status).toBe(200)
    expect(calls).toHaveLength(1)

    // overloaded: one retry, then through
    typesafeStatus = 503
    expect((await post('/api/chat', { trip: 'trip-off', device: nextDevice(), name: 'Cem', text: 'Moin' })).status).toBe(200)
    expect(calls).toHaveLength(3)

    expect((await feed('trip-off')).messages.map((m) => m.text)).toEqual(['Du Idiot', 'Hallo', 'Moin'])
  })

  it('rejects broken requests', async () => {
    expect((await post('/api/chat', { trip: 'trip-x', device: nextDevice(), name: 'Anna', text: '' })).status).toBe(400)
    expect((await call('/api/chat', { method: 'POST', body: 'kein json' })).status).toBe(400)
    expect((await call('/api/chat')).status).toBe(400)
    expect((await call('/api/chat?trip=t&after=-3')).status).toBe(400)
    expect(calls).toHaveLength(0)
  })
})
