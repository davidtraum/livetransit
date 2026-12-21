import de, { type Messages } from '../../app/src/i18n/de'
import { DEFAULT_LOCALE, INTL_LOCALES, LOCALES, type Locale } from '../../app/src/i18n/detect'
import en from '../../app/src/i18n/en'
import it from '../../app/src/i18n/it'
import pl from '../../app/src/i18n/pl'
import { polishPlural } from '../../app/src/i18n/plural'
import { splitLineName } from '../../shared/lineName'
import type { LiveWords } from '../../shared/live'
import { noteKey, noteTopic, NOTIFY, type Note, type NoteTopic } from '../../shared/notify'
import { shortStation } from '../../shared/stationName'
import type { Push } from './fcm'

/*
 * The words of a notification, in the language of the device. They come from
 * the app's own texts (app/src/i18n, keys notify.* and current.issue.*), so
 * every language the app speaks has them; this reads the same message syntax
 * vue-i18n does, as far as those texts use it: {name}, {'literal'} and
 * "a | b | c" picked by the count n.
 */

const MESSAGES: Record<Locale, Messages> = { de, en, pl, it }

export const toLocale = (raw: string): Locale => (LOCALES.includes(raw as Locale) ? (raw as Locale) : DEFAULT_LOCALE)

/** vue-i18n's plural rule for languages without one of their own. */
function defaultPlural(n: number, choices: number): number {
  const c = Math.abs(n)
  if (choices === 2) return c ? (c > 1 ? 1 : 0) : 1
  return c ? Math.min(c, 2) : 0
}

type Params = Record<string, string | number>

/** A text of the app in `locale` (German where one is missing), with `params` filled in; `n` picks the plural form. */
export function translate(locale: Locale, key: string, params: Params = {}): string {
  const find = (tree: unknown) =>
    key.split('.').reduce<unknown>((node, k) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[k] : undefined), tree)
  const found = find(MESSAGES[locale]) ?? find(MESSAGES.de)
  if (typeof found !== 'string') return key
  let text: string = found
  const choices = text.split(' | ')
  if (choices.length > 1) {
    const n = typeof params.n === 'number' ? params.n : 1
    const i = locale === 'pl' ? polishPlural(n, choices.length) : defaultPlural(n, choices.length)
    text = choices[Math.min(Math.max(0, i), choices.length - 1)]
  }
  return text.replace(/\{'([^']*)'\}|\{(\w+)\}/g, (_all: string, literal: string | undefined, name: string | undefined) =>
    literal !== undefined ? literal : name !== undefined && name in params ? String(params[name]) : '',
  )
}

export interface NoteContext {
  locale: Locale
  timeZone: string
  /** server time */
  now: number
  /** where the journey goes, as the app shows it */
  goal: string
}

const CHANNEL: Record<NoteTopic, string> = { live: 'live', changes: 'changes', transfers: 'transfers', checkin: 'checkin', chat: 'chat' }
const THREAD: Record<NoteTopic, string> = { live: 'journey', changes: 'journey', transfers: 'journey', checkin: 'checkin', chat: 'chat' }
const END_KEY = { arrived: 'arrived', timeout: 'timeout', 'off-route': 'offRoute', elsewhere: 'elsewhere' } as const

/** Short, stable tag for a key (APNs allows 64 bytes). */
function hash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}

function clock(locale: Locale, timeZone: string) {
  let format: Intl.DateTimeFormat
  try {
    format = new Intl.DateTimeFormat(INTL_LOCALES[locale], { hour: '2-digit', minute: '2-digit', timeZone })
  } catch {
    format = new Intl.DateTimeFormat(INTL_LOCALES[locale], { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })
  }
  return (t: number | null) => (t == null ? '' : format.format(new Date(t * 1000)))
}

/** The words of the live notification (shared/live.ts), in the language and time zone of the device. */
export function liveWords(locale: Locale, timeZone: string): LiveWords {
  const t = (key: string, params: Params = {}) => translate(locale, key, params)
  const time = clock(locale, timeZone)
  return {
    t,
    time: (epoch) => time(epoch),
    // as formatDuration in the app
    duration: (seconds) => {
      const total = Math.max(0, Math.round(seconds / 60))
      if (total < 60) return t('time.minutes', { m: total })
      const h = Math.floor(total / 60)
      const m = total % 60
      return m ? t('time.hoursMinutes', { h, m }) : t('time.hours', { h })
    },
  }
}

/** Within this many seconds something counts as "now" rather than "in n min". */
const NOW_SECONDS = 45

/** Title, body and the rest of a notification, in the device's language. */
export function notePush(n: Note, c: NoteContext): Push {
  const t = (key: string, params: Params = {}) => translate(c.locale, key, params)
  const time = clock(c.locale, c.timeZone)
  const line = (l: string | null) => (l ? splitLineName(l).line : '')
  const place = (p: string | null) => (p ? shortStation(p) : '')
  const inMinutes = (at: number) => Math.max(1, Math.round((at - c.now) / 60))
  const soon = (at: number) => at - c.now >= NOW_SECONDS
  const platform = (track: string | null, rail: boolean) => (track ? t(`notify.platform.${rail ? 'track' : 'bay'}`, { track }) : null)

  const topic = noteTopic(n)
  const push = (title: string, body: string, tag: string, ttl: number, route = '/journey'): Push => ({
    title,
    body,
    channel: CHANNEL[topic],
    tag,
    thread: THREAD[topic],
    ttl,
    data: { route, kind: n.kind },
  })

  switch (n.kind) {
    case 'issue': {
      const title = t(`current.issue.${n.issue}`, { line: line(n.line), place: place(n.place), track: n.track ?? '', n: n.minutes ?? 0 })
      const params = { goal: c.goal, place: place(n.place), line: line(n.line), time: time(n.time), n: n.minutes ?? 0 }
      return push(title, t(`notify.issue.${n.issue}`, params), `issue-${hash(noteKey(n))}`, 30 * 60)
    }
    case 'delay': {
      const params = { place: place(n.place), time: time(n.time), n: n.minutes }
      const late = n.minutes >= NOTIFY.delayStepMinutes
      return push(t(late ? 'current.issue.late' : 'current.ok', params), t(late ? 'notify.delay.late' : 'notify.delay.onTime', params), 'delay', 30 * 60)
    }
    case 'setOff': {
      const where = platform(n.track, n.rail)
      const params = { line: line(n.line), stop: place(n.stop), time: time(n.time), platform: where ?? '' }
      const title = n.walk
        ? soon(n.leaveAt)
          ? t('notify.setOff.walkSoon', { n: inMinutes(n.leaveAt) })
          : t('notify.setOff.walkNow')
        : soon(n.time)
          ? t('notify.setOff.departsSoon', { line: params.line, n: inMinutes(n.time) })
          : t('notify.setOff.departsNow', { line: params.line })
      const body = t(`notify.setOff.${n.walk ? 'walk' : 'board'}${where ? 'Platform' : ''}`, params)
      return push(title, body, 'guide', Math.max(60, n.time - c.now))
    }
    case 'change': {
      const where = platform(n.track, n.rail)
      const title = soon(n.arrives) ? t('notify.change.soon', { place: place(n.at), n: inMinutes(n.arrives) }) : t('notify.change.now', { place: place(n.at) })
      const next = t(`notify.change.${where ? 'nextPlatform' : 'next'}`, { line: line(n.line), time: time(n.time), platform: where ?? '' })
      const spare = n.spare < 0 ? t('notify.change.missed') : t('notify.change.spare', { n: Math.floor(n.spare / 60) })
      return push(title, `${next} ${spare}`, 'guide', Math.max(60, n.time - c.now))
    }
    case 'arrive': {
      const title = soon(n.arrives) ? t('notify.arrive.soon', { place: place(n.at), n: inMinutes(n.arrives) }) : t('notify.arrive.now', { place: place(n.at) })
      return push(title, t('notify.arrive.body', { time: time(n.arrives) }), 'guide', Math.max(60, n.arrives - c.now + 120))
    }
    case 'board': {
      // a bare number ("460") says nothing on its own: "Bus 460", as on the journey page
      const name = line(n.line)
      const named = /^\d+$/.test(name) ? `${t(`modes.${n.mode}`)} ${name}` : name
      return push(t('notify.board.title', { line: named }), t('notify.board.body'), 'guide', Math.max(60, n.time + NOTIFY.boardWindowSeconds - c.now))
    }
    case 'checkinEnd':
      return push(t('notify.checkin.title'), t(`notify.checkin.${END_KEY[n.reason]}`, { stop: place(n.stop), line: line(n.line) }), 'checkin', 3600)
    case 'chat':
      return push(t('notify.chat.title', { line: line(n.line) }), t('notify.chat.body', { name: n.name, text: n.text }), 'chat', 15 * 60, '/chat')
  }
}
