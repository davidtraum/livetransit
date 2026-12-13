/**
 * Stops a connection has to pass through ("Zwischenhalte"). The upstream
 * (MOTIS) takes at most two, and only stop ids, no coordinates.
 */
export const MAX_VIAS = 2

/** Longest minimum stay at a via stop the API accepts, in minutes. */
export const MAX_VIA_STAY = 24 * 60
