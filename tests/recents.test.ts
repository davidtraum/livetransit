import { describe, expect, it } from 'vitest'
import { normalize } from '../shared/normalize'
import { matchRecents, pushRecent } from '../app/src/lib/recents'

const byId = (t: { id: string }) => t.id

describe('pushRecent', () => {
  it('puts the new entry on top', () => {
    expect(pushRecent([{ id: 'a' }, { id: 'b' }], { id: 'c' }, byId, 5).map(byId)).toEqual(['c', 'a', 'b'])
  })

  it('moves an entry used again to the top instead of listing it twice', () => {
    expect(pushRecent([{ id: 'a' }, { id: 'b' }, { id: 'c' }], { id: 'b' }, byId, 5).map(byId)).toEqual(['b', 'a', 'c'])
  })

  it('keeps the newest entry when an older one shares its key', () => {
    const list = pushRecent([{ id: 'a', name: 'alt' }], { id: 'a', name: 'neu' }, byId, 5)
    expect(list).toEqual([{ id: 'a', name: 'neu' }])
  })

  it('drops the oldest entries past the limit', () => {
    expect(pushRecent([{ id: 'a' }, { id: 'b' }, { id: 'c' }], { id: 'd' }, byId, 3).map(byId)).toEqual(['d', 'a', 'b'])
  })

  it('does not change the list it was given', () => {
    const list = [{ id: 'a' }]
    pushRecent(list, { id: 'b' }, byId, 5)
    expect(list).toEqual([{ id: 'a' }])
  })

  it('tells searches apart by start and destination', () => {
    const key = (s: { from: string; to: string }) => `${s.from}>${s.to}`
    const list = pushRecent([{ from: 'A', to: 'B' }], { from: 'B', to: 'A' }, key, 5)
    expect(list).toEqual([
      { from: 'B', to: 'A' },
      { from: 'A', to: 'B' },
    ])
    expect(pushRecent(list, { from: 'A', to: 'B' }, key, 5)).toEqual([
      { from: 'A', to: 'B' },
      { from: 'B', to: 'A' },
    ])
  })
})

describe('matchRecents', () => {
  const recents = [{ name: 'Köln Hbf' }, { name: 'Frankfurt (Main) Hbf' }, { name: 'Köln Messe/Deutz' }]

  it('finds entries containing the typed text, ignoring case and accents', () => {
    expect(matchRecents(recents, 'koln').map((r) => r.name)).toEqual(['Köln Hbf', 'Köln Messe/Deutz'])
    expect(matchRecents(recents, 'HBF').map((r) => r.name)).toEqual(['Köln Hbf', 'Frankfurt (Main) Hbf'])
    expect(matchRecents(recents, 'main) h').map((r) => r.name)).toEqual(['Frankfurt (Main) Hbf'])
  })

  it('finds nothing for blank input or text that fits no entry', () => {
    expect(matchRecents(recents, '  ')).toEqual([])
    expect(matchRecents(recents, 'Berlin')).toEqual([])
  })

  it('strips accents and outer spaces', () => {
    expect(normalize(' Zürich Flughafen ')).toBe('zurich flughafen')
  })
})
