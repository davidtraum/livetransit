import { describe, expect, it } from 'vitest'
import { toModeGroup, upstreamModesFor } from '../shared/modes'

describe('toModeGroup', () => {
  it('takes upstream OTHER with a line name for a monorail', () => {
    expect(toModeGroup('OTHER', '60')).toBe('monorail')
  })

  it('takes upstream OTHER without a line name for a trip of unknown kind', () => {
    expect(toModeGroup('OTHER', '')).toBe('other')
    expect(toModeGroup('OTHER', null)).toBe('other')
    expect(toModeGroup('OTHER', '  ')).toBe('other')
  })

  it('keeps OTHER a monorail where no line is known (modes of a stop)', () => {
    expect(toModeGroup('OTHER')).toBe('monorail')
  })

  it('maps other modes whatever the line', () => {
    expect(toModeGroup('REGIONAL_RAIL', '')).toBe('regional')
    expect(toModeGroup('AIRPLANE', 'LH1')).toBeNull()
  })
})

describe('upstreamModesFor', () => {
  it('asks for upstream OTHER for trips of unknown kind', () => {
    expect(upstreamModesFor(['other'])).toEqual(['OTHER'])
  })
})
