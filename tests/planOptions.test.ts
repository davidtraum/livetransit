import { describe, expect, it } from 'vitest'
import { DEFAULT_PLAN_OPTIONS, isDefaultPlanOptions, validPlanOptions } from '../shared/planOptions'

describe('validPlanOptions', () => {
  it('keeps what makes sense and falls back to the defaults for the rest', () => {
    expect(validPlanOptions(null)).toEqual(DEFAULT_PLAN_OPTIONS)
    expect(validPlanOptions({ bikes: true, maxTransfers: 0, transferTime: 10, accessible: true })).toEqual({
      bikes: true,
      maxTransfers: 0,
      transferTime: 10,
      accessible: true,
    })
    expect(validPlanOptions({ bikes: 'yes', maxTransfers: -1, transferTime: 2.5, accessible: 1 })).toEqual(DEFAULT_PLAN_OPTIONS)
    expect(validPlanOptions({ maxTransfers: 99, transferTime: 999 })).toEqual(DEFAULT_PLAN_OPTIONS)
  })

  it('tells the defaults apart', () => {
    expect(isDefaultPlanOptions({ ...DEFAULT_PLAN_OPTIONS })).toBe(true)
    expect(isDefaultPlanOptions({ ...DEFAULT_PLAN_OPTIONS, maxTransfers: 0 })).toBe(false)
    expect(isDefaultPlanOptions({ ...DEFAULT_PLAN_OPTIONS, transferTime: 5 })).toBe(false)
  })
})
