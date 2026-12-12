import { noul, TypeSafeClient, type NoulQuestion } from '@typesafe-ai/sdk'
import type { ChatField } from '../../shared/types'

/*
 * Every chat name and message is checked by Jev, TypeSafe's decision model,
 * before anybody else sees it. Offensive ones are turned down. Fails closed:
 * without a verdict (no API key, Jev unreachable, odd answer) nothing is posted.
 */

/** From this probability of "offensive" on, Jev's verdict turns a name or message down. */
export const REJECT_FROM = 0.5

const POLICY =
  'Offensive means: insulting, harassing or demeaning a person or group; slurs; hate speech or discrimination ' +
  '(for example because of origin, skin colour, religion, gender, sexual orientation or disability); sexual or obscene content; ' +
  'threats, calls for violence or glorifying it; extremist or Nazi slogans, codes and symbols; vulgar profanity. ' +
  'Judge the meaning in any language, also when words are misspelled, abbreviated or disguised with spaces, digits or symbols. ' +
  'Everyday talk between passengers is fine: delays, the weather, small talk, jokes and mild frustration that insults nobody.'

const CONTEXT = 'A public chat among the passengers of one train, tram or bus. Everybody on board can read it.'

const QUESTIONS: Record<ChatField, NoulQuestion> = {
  name: noul(`Is the display name in the state offensive or unacceptable as a public nickname? ${POLICY}`),
  text: noul(`Is the chat message in the state offensive? ${POLICY}`),
}

/** Asks Jev the given yes/no questions about `state`; resolves to the probability of "yes" per question. */
export type Ask = (state: Record<string, string>, questions: Record<string, NoulQuestion>) => Promise<Record<string, number>>

/** No verdict could be had: the caller must not post. */
export class ModerationUnavailable extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'ModerationUnavailable'
  }
}

/**
 * Checks a display name and, if given, a message in one request.
 * Resolves to the fields Jev considers offensive (empty = fine to post).
 * @throws {ModerationUnavailable} no client, the request failed, or the answer is unusable
 */
export async function moderate(ask: Ask | null, input: { name: string; text?: string }): Promise<ChatField[]> {
  if (!ask) throw new ModerationUnavailable('no TypeSafe API key configured')
  const fields: ChatField[] = input.text === undefined ? ['name'] : ['name', 'text']
  const state: Record<string, string> = { context: CONTEXT, displayName: input.name }
  if (input.text !== undefined) state.message = input.text
  const questions = Object.fromEntries(fields.map((f) => [f, QUESTIONS[f]]))

  let answers: Record<string, number>
  try {
    answers = await ask(state, questions)
  } catch (e) {
    throw new ModerationUnavailable('Jev request failed', { cause: e })
  }
  return fields.filter((f) => {
    const p = answers[f]
    if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 1) throw new ModerationUnavailable(`no usable answer for "${f}"`)
    return p >= REJECT_FROM
  })
}

let client: { key: string; ask: Ask } | null = null

/** Jev via the TypeSafe API; null without an API key. One client per isolate. */
export function jevAsk(apiKey: string | undefined): Ask | null {
  const key = apiKey?.trim()
  if (!key) return null
  if (client?.key === key) return client.ask
  // somebody is waiting for their message: answer or give up quickly. Bodies are about 1.5 KB;
  // without compression they go out the same way in every runtime (the SDK only has zstd on Node).
  const typesafe = new TypeSafeClient({ apiKey: key, timeout: 6000, retry: { maxRetries: 1 }, compression: false })
  const ask: Ask = async (state, questions) => {
    const { answers } = await typesafe.systemOne({ state, questions })
    return Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, a.noul]))
  }
  client = { key, ask }
  return ask
}
