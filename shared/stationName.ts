/**
 * A station's name as the journey shows it, shorter: "Neuwied Bahnhof" → "Neuwied",
 * "Koblenz Hauptbahnhof" → "Koblenz Hbf". Only for showing: matching, searching and the
 * way there keep the full name.
 *
 * "Bahnhof" stays where it is the name itself rather than a suffix to a place:
 * "Bahnhof", "Neuwied, Bahnhof", "Am Bahnhof", "Alter Bahnhof"; so does a plain "Hauptbahnhof".
 */
export function shortStation(name: string): string {
  if (name.trim() === 'Hauptbahnhof') return name
  const short = name.replace(/\bHauptbahnhof\b/g, 'Hbf').replace(TRAILING_BAHNHOF, (all, word: string) =>
    KEEP_BEFORE.has(word.toLowerCase()) ? all : word,
  )
  return short.trim() || name
}

/** a word, then " Bahnhof" at the end */
const TRAILING_BAHNHOF = /([^\s,]+)\s+Bahnhof$/

/** words before "Bahnhof" that make it the name of a stop ("Am Bahnhof", "Alter Bahnhof") */
const KEEP_BEFORE = new Set([
  'am',
  'an',
  'beim',
  'vorm',
  'hinterm',
  'zum',
  'alter',
  'alten',
  'alt',
  'neuer',
  'neuen',
  'oberer',
  'oberen',
  'unterer',
  'unteren',
  'kleiner',
  'großer',
  'ehem.',
  'ehemaliger',
])
