/**
 * Chat among the people checked in on the same vehicle. The rules every name
 * and message must meet before it is checked for offensive content, shared by
 * the app (counter, early feedback) and the worker (the binding check).
 */
export const CHAT = {
  /** longest message, in characters */
  maxText: 300,
  minName: 2,
  maxName: 24,
  /** messages a chat keeps; older ones fall off */
  keep: 100,
  /** a chat forgets everything this long after its last message */
  idleSeconds: 24 * 3600,
  /** per sender: attempts at least this far apart … */
  minGapSeconds: 2,
  /** … and at most this many within `windowSeconds` (rejected ones count too) */
  burst: 8,
  windowSeconds: 60,
} as const

/** Control, zero-width and text-direction characters: invisible, or used to disguise text. */
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F­؜᠎​-‏‪-‮⁠-⁯﻿]/g

/** Length in characters as people count them (an emoji is not two). */
export const charCount = (s: string) => Array.from(s).length

/** One line, hidden characters removed, any run of whitespace as a single space. */
function tidy(raw: string): string {
  return raw.normalize('NFC').replace(HIDDEN, '').replace(/\s+/g, ' ').trim()
}

/** A usable display name, or null: 2–24 characters with at least one letter or digit. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 200) return null
  const name = tidy(raw)
  const n = charCount(name)
  if (n < CHAT.minName || n > CHAT.maxName || !/[\p{L}\p{N}]/u.test(name)) return null
  return name
}

/** A usable message, or null: not empty and at most 300 characters. */
export function cleanText(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 4 * CHAT.maxText) return null
  const text = tidy(raw)
  const n = charCount(text)
  return n >= 1 && n <= CHAT.maxText ? text : null
}
