import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'
import de from '../app/src/i18n/de'
import { detectLocale } from '../app/src/i18n/detect'
import en from '../app/src/i18n/en'
import italian from '../app/src/i18n/it'
import pl from '../app/src/i18n/pl'
import { polishPlural } from '../app/src/i18n/plural'

describe('detectLocale', () => {
  it('takes the first supported language in order of preference', () => {
    expect(detectLocale(['de-DE', 'en-US'])).toBe('de')
    expect(detectLocale(['en-US', 'de-DE'])).toBe('en')
    expect(detectLocale(['pl-PL', 'en-US'])).toBe('pl')
    expect(detectLocale(['it-IT', 'de-DE'])).toBe('it')
  })

  it('understands regional variants and odd spellings', () => {
    expect(detectLocale(['de-AT'])).toBe('de')
    expect(detectLocale(['de_CH'])).toBe('de')
    expect(detectLocale(['EN-gb'])).toBe('en')
    expect(detectLocale(['PL_pl'])).toBe('pl')
    expect(detectLocale(['it-CH'])).toBe('it')
    expect(detectLocale(['IT_it'])).toBe('it')
  })

  it('skips languages it does not have', () => {
    expect(detectLocale(['fr-FR', 'de'])).toBe('de')
    expect(detectLocale(['cs-CZ', 'pl'])).toBe('pl')
    expect(detectLocale(['es-ES', 'it'])).toBe('it')
  })

  it('falls back to English', () => {
    expect(detectLocale(['fr-FR', 'cs'])).toBe('en')
    expect(detectLocale([])).toBe('en')
  })
})

type Tree = { [key: string]: string | Tree }

function flatten(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>()
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (typeof v === 'string') out.set(key, v)
    else for (const [kk, vv] of flatten(v, key)) out.set(kk, vv)
  }
  return out
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
const choices = (text: string) => text.split(' | ').length

// Polish has one plural form more than German: "one | few | many" for "one | other".
const translations = [
  { name: 'English', texts: flatten(en), extraForms: 0 },
  { name: 'Polish', texts: flatten(pl), extraForms: 1 },
  { name: 'Italian', texts: flatten(italian), extraForms: 0 },
]

describe('translations', () => {
  const deTexts = flatten(de)

  describe.each(translations)('$name', ({ texts, extraForms }) => {
    it('has the same keys as German', () => {
      expect([...texts.keys()].sort()).toEqual([...deTexts.keys()].sort())
    })

    it('uses the same placeholders and matching plural forms', () => {
      for (const [key, text] of deTexts) {
        const other = texts.get(key) ?? ''
        expect(new Set(placeholders(other)), key).toEqual(new Set(placeholders(text)))
        const expected = choices(text) === 1 ? 1 : choices(text) + extraForms
        expect(choices(other), key).toBe(expected)
      }
    })

    it('has no empty texts and no characters vue-i18n would read as syntax', () => {
      for (const [key, text] of texts) {
        expect(text.trim(), key).not.toBe('')
        expect(text, key).not.toMatch(/[@$]/)
      }
    })
  })

  it('has no empty German texts and no characters vue-i18n would read as syntax', () => {
    for (const [key, text] of deTexts) {
      expect(text.trim(), key).not.toBe('')
      expect(text, key).not.toMatch(/[@$]/)
    }
  })
})

describe('polishPlural', () => {
  const forms = ['one', 'few', 'many']
  const form = (n: number) => forms[polishPlural(n, 3)]

  it('picks one, few and many like Polish does', () => {
    expect(form(1)).toBe('one')
    for (const n of [2, 3, 4, 22, 23, 24, 102, 1004]) expect(form(n), String(n)).toBe('few')
    for (const n of [0, 5, 11, 12, 13, 14, 15, 21, 25, 111, 112, 1000]) expect(form(n), String(n)).toBe('many')
  })

  it('has a separate form for zero when there are four', () => {
    expect([0, 1, 2, 5, 12, 22].map((n) => polishPlural(n, 4))).toEqual([0, 1, 2, 3, 3, 2])
  })
})

describe('Polish in vue-i18n', () => {
  const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl }, pluralRules: { pl: polishPlural } })
  const t = i18n.global.t

  it('picks the right plural form', () => {
    expect([0, 1, 2, 5, 12, 22, 25].map((n) => t('chat.unread', n))).toEqual([
      'Brak nowych wiadomości',
      'Jedna nowa wiadomość',
      '2 nowe wiadomości',
      '5 nowych wiadomości',
      '12 nowych wiadomości',
      '22 nowe wiadomości',
      '25 nowych wiadomości',
    ])
    expect(t('journey.transfers', 3)).toBe('3 przesiadki')
    expect(t('trip.position.gpsHint', 1)).toBe('Pozycja GPS od jednej zameldowanej osoby na pokładzie')
    expect(t('trip.position.gpsHint', 3)).toBe('Pozycja GPS od 3 zameldowanych osób na pokładzie')
    expect([1, 2, 5, 22, 112].map((n) => t('profile.points', n))).toEqual(['1 punkt', '2 punkty', '5 punktów', '22 punkty', '112 punktów'])
    expect(t('profile.toNextLevel', { n: 3, level: 4 }, 3)).toBe('Jeszcze 3 punkty do poziomu 4')
  })

  it('fills in values', () => {
    expect(t('planner.clearField', { field: 'Skąd' })).toBe('Wyczyść pole „Skąd”')
  })
})

describe('Italian in vue-i18n', () => {
  const i18n = createI18n({ legacy: false, locale: 'it', messages: { it: italian } })
  const t = i18n.global.t

  it('picks the right plural form', () => {
    expect([0, 1, 2, 5].map((n) => t('chat.unread', n))).toEqual([
      'Nessun nuovo messaggio',
      'Un nuovo messaggio',
      '2 nuovi messaggi',
      '5 nuovi messaggi',
    ])
    expect([0, 1, 3].map((n) => t('journey.transfers', n))).toEqual(['Diretto', '1 cambio', '3 cambi'])
    expect(t('trip.position.gpsHint', 1)).toBe('Posizione GPS da una persona a bordo con check-in')
    expect(t('trip.position.gpsHint', 4)).toBe('Posizione GPS da 4 persone a bordo con check-in')
    expect([1, 2].map((n) => t('profile.ridePoints', n))).toEqual(['+1 punto', '+2 punti'])
    expect(t('profile.toNextLevel', { n: 1, level: 2 }, 1)).toBe('Manca 1 punto al livello 2')
  })

  it('fills in values and keeps apostrophes', () => {
    expect(t('planner.clearField', { field: 'Da' })).toBe('Cancella il campo “Da”')
    expect(t('planner.timeMode')).toBe('L’orario si riferisce a')
  })
})
