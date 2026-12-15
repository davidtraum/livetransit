import { describe, expect, it } from 'vitest'
import { shortStation } from '../app/src/lib/stationName'

describe('shortStation', () => {
  it('drops "Bahnhof" after the place', () => {
    expect(shortStation('Neuwied Bahnhof')).toBe('Neuwied')
    expect(shortStation('Koblenz Ehrenbreitstein Bahnhof')).toBe('Koblenz Ehrenbreitstein')
    expect(shortStation('Frankfurt (Main) Süd Bahnhof')).toBe('Frankfurt (Main) Süd')
  })

  it('shortens "Hauptbahnhof" to "Hbf"', () => {
    expect(shortStation('Koblenz Hauptbahnhof')).toBe('Koblenz Hbf')
    expect(shortStation('Berlin Hauptbahnhof (tief)')).toBe('Berlin Hbf (tief)')
    expect(shortStation('Frankfurt(Main)Hauptbahnhof')).toBe('Frankfurt(Main)Hbf')
  })

  it('keeps "Bahnhof" where it is the name of the stop', () => {
    expect(shortStation('Bahnhof')).toBe('Bahnhof')
    expect(shortStation('Neuwied, Bahnhof')).toBe('Neuwied, Bahnhof')
    expect(shortStation('Am Bahnhof')).toBe('Am Bahnhof')
    expect(shortStation('Linz, Alter Bahnhof')).toBe('Linz, Alter Bahnhof')
    expect(shortStation('Hauptbahnhof')).toBe('Hauptbahnhof')
  })

  it('leaves other names alone', () => {
    expect(shortStation('Bahnhofstraße 5')).toBe('Bahnhofstraße 5')
    expect(shortStation('Hauptbahnhofstraße')).toBe('Hauptbahnhofstraße')
    expect(shortStation('Köln Messe/Deutz')).toBe('Köln Messe/Deutz')
    expect(shortStation('Paris Gare de Lyon')).toBe('Paris Gare de Lyon')
  })
})
