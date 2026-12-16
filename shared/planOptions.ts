/** Further settings of a connection search, besides the vehicles. */
export type PlanOptions = {
  /** only connections that take a bicycle along */
  bikes: boolean
  /** at most this many changes; 0 = direct connections only, null = any number */
  maxTransfers: number | null
  /** extra minutes reserved for every change */
  transferTime: number
  /** walks and changes without stairs (lifts, ramps) */
  accessible: boolean
}

export const DEFAULT_PLAN_OPTIONS: Readonly<PlanOptions> = { bikes: false, maxTransfers: null, transferTime: 0, accessible: false }

/** What the planner offers for the number of changes: any, at most 2, at most 1, direct only. */
export const MAX_TRANSFER_CHOICES: readonly (number | null)[] = [null, 2, 1, 0]
/** What the planner offers as extra time per change, in minutes. */
export const TRANSFER_TIME_CHOICES: readonly number[] = [0, 5, 10, 15]

/** limits of what the API takes (wider than the choices, for older or newer apps) */
export const MAX_TRANSFERS_LIMIT = 10
export const MAX_TRANSFER_TIME = 60

const intIn = (v: unknown, max: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : null

/** Stored or received options, as far as they make sense; the rest from the defaults. */
export function validPlanOptions(o: unknown): PlanOptions {
  const v = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>
  return {
    bikes: v.bikes === true,
    maxTransfers: intIn(v.maxTransfers, MAX_TRANSFERS_LIMIT),
    transferTime: intIn(v.transferTime, MAX_TRANSFER_TIME) ?? 0,
    accessible: v.accessible === true,
  }
}

export const isDefaultPlanOptions = (o: PlanOptions) =>
  !o.bikes && o.maxTransfers === null && o.transferTime === 0 && !o.accessible
