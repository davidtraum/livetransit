import { describe, expect, it } from 'vitest'
import { allDay, groupHours, weekdayName } from '../app/src/lib/stationHours'

const day = (d: number, from: string, to: string) => ({ day: d, from, to })

describe('groupHours', () => {
  it('joins days in a row with the same hours', () => {
    const week = [0, 1, 2, 3, 4].map((d) => day(d, '06:00', '22:00')).concat([day(5, '07:00', '20:00'), day(6, '07:00', '20:00')])
    expect(groupHours(week)).toEqual([
      { first: 0, last: 4, from: '06:00', to: '22:00' },
      { first: 5, last: 6, from: '07:00', to: '20:00' },
    ])
  })

  it('keeps days apart that do not follow each other, in weekday order', () => {
    expect(groupHours([day(4, '08:00', '18:00'), day(0, '08:00', '18:00')])).toEqual([
      { first: 0, last: 0, from: '08:00', to: '18:00' },
      { first: 4, last: 4, from: '08:00', to: '18:00' },
    ])
  })

  it('has nothing for no hours', () => {
    expect(groupHours([])).toEqual([])
  })
})

describe('allDay', () => {
  it('knows the ways DB writes "all day"', () => {
    expect(allDay({ from: '00:00', to: '24:00' })).toBe(true)
    expect(allDay({ from: '00:00', to: '23:59' })).toBe(true)
    expect(allDay({ from: '06:00', to: '24:00' })).toBe(false)
  })
})

describe('weekdayName', () => {
  it('starts the week on Monday', () => {
    expect(weekdayName(0, 'en')).toBe('Mon')
    expect(weekdayName(6, 'en')).toBe('Sun')
  })
})
