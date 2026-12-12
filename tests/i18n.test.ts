import { describe, expect, it } from 'vitest'
import de from '../app/src/i18n/de'
import { detectLocale } from '../app/src/i18n/detect'
import en from '../app/src/i18n/en'

describe('detectLocale', () => {
  it('takes the first supported language in order of preference', () => {
    expect(detectLocale(['de-DE', 'en-US'])).toBe('de')
    expect(detectLocale(['en-US', 'de-DE'])).toBe('en')
  })

  it('understands regional variants and odd spellings', () => {
    expect(detectLocale(['de-AT'])).toBe('de')
    expect(detectLocale(['de_CH'])).toBe('de')
    expect(detectLocale(['EN-gb'])).toBe('en')
  })

  it('skips languages it does not have', () => {
    expect(detectLocale(['fr-FR', 'de'])).toBe('de')
  })

  it('falls back to English', () => {
    expect(detectLocale(['fr-FR', 'pl'])).toBe('en')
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

describe('translations', () => {
  const deTexts = flatten(de)
  const enTexts = flatten(en)

  it('has the same keys in German and English', () => {
    expect([...enTexts.keys()].sort()).toEqual([...deTexts.keys()].sort())
  })

  it('uses the same placeholders and plural forms in both languages', () => {
    for (const [key, text] of deTexts) {
      const other = enTexts.get(key) ?? ''
      expect(new Set(placeholders(other)), key).toEqual(new Set(placeholders(text)))
      expect(choices(other), key).toBe(choices(text))
    }
  })

  it('has no empty texts and no characters vue-i18n would read as syntax', () => {
    for (const [key, text] of [...deTexts, ...enTexts]) {
      expect(text.trim(), key).not.toBe('')
      expect(text, key).not.toMatch(/[@$]/)
    }
  })
})
