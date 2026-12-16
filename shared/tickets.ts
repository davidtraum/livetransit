/**
 * Prices and tickets of a connection: a link to the booking search of bahn.de,
 * filled in with where the rides start and end and when. DB offers no public
 * API for prices or booking, so both stay on bahn.de; its results show the price
 * of every connection.
 *
 * The app links to the worker (`/api/tickets`), which knows the DB station
 * numbers (EVA) of German stations, and sends the browser on to bahn.de. A stop
 * without one (a bus stop, a station abroad) goes there by its spot, as bahn.de
 * takes addresses; without that by its name, to be picked on bahn.de.
 */

import { stopPlaceDhid } from './dhid'
import type { Journey, JourneyTransitLeg } from './types'

/** The part of a connection a ticket is for: from boarding the first ride to leaving the last one. */
export interface TicketTrip {
  /** stop ids (Transitous) */
  fromId: string
  toId: string
  /** names as the app shows them, in case DB does not know the stops */
  fromName: string
  toName: string
  /** planned departure of the first ride (epoch seconds) */
  dep: number
}

/** bahn.de still sells a ticket for a train that left this recently (and the link still finds it). */
export const TICKET_GRACE_SECONDS = 10 * 60

/**
 * What a connection needs a ticket for, or null when there is nothing to buy on
 * bahn.de: no ride, neither end in Germany, stops without ids (saved before they
 * were known), or the first ride left too long ago.
 */
export function ticketTrip(journey: Journey, now: number): TicketTrip | null {
  const rides = journey.legs.filter((l): l is JourneyTransitLeg => l.kind === 'transit')
  const first = rides[0]
  const last = rides.at(-1)
  if (!first || !last || !first.from.id || !last.to.id) return null
  // DB sells tickets within, to and from Germany
  if (!stopPlaceDhid(first.from.id) && !stopPlaceDhid(last.to.id)) return null
  const dep = first.from.scheduled ?? first.from.time
  if (dep == null || now > dep + TICKET_GRACE_SECONDS) return null
  return { fromId: first.from.id, toId: last.to.id, fromName: first.from.name, toName: last.to.name, dep }
}

/** The query of `/api/tickets` for a trip. */
export function ticketQuery(trip: TicketTrip): string {
  return new URLSearchParams({
    from: trip.fromId,
    to: trip.toId,
    fromName: trip.fromName,
    toName: trip.toName,
    time: String(trip.dep),
  }).toString()
}

const MAX_ID = 300
const MAX_NAME = 200

/** A trip from the query of `/api/tickets`; null if anything is missing or out of range. */
export function parseTicketQuery(params: URLSearchParams): TicketTrip | null {
  const text = (key: string, max: number) => {
    const v = params.get(key)?.trim() ?? ''
    return v.length > 0 && v.length <= max ? v : null
  }
  const fromId = text('from', MAX_ID)
  const toId = text('to', MAX_ID)
  const fromName = text('fromName', MAX_NAME)
  const toName = text('toName', MAX_NAME)
  const time = params.get('time') ?? ''
  if (!fromId || !toId || !fromName || !toName || !/^\d{9,11}$/.test(time)) return null
  return { fromId, toId, fromName, toName, dep: Number(time) }
}

/** Where a ticket search on bahn.de starts or ends, as far as it is known. */
export interface TicketPlace {
  name: string
  /** DB station number (EVA), for stations of DB */
  eva?: number | null
  lat?: number | null
  lon?: number | null
}

const BAHN_SEARCH = 'https://www.bahn.de/buchung/fahrplan/suche'

/** "2026-12-16T08:05:00": the time in Germany, the way bahn.de takes it. */
export function germanLocalTime(epochSeconds: number): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochSeconds * 1000))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '00'
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}`
}

/** Location ids of DB have no escaping: an "@" or "=" in a name would end its field early. */
const idText = (s: string) => s.replace(/[@=]/g, ' ').replace(/\s+/g, ' ').trim()
const micro = (degrees: number) => String(Math.round(degrees * 1e6))

interface SearchPlace {
  name: string
  /** location id: "A=1@…" a station, "A=2@…" an address */
  id?: string
  type?: 'ST' | 'ADR'
  eva?: string
}

function searchPlace(p: TicketPlace): SearchPlace {
  const name = idText(p.name)
  if (p.eva && Number.isInteger(p.eva) && p.eva > 0) {
    return { name, id: `A=1@O=${name}@L=${p.eva}@`, type: 'ST', eva: String(p.eva) }
  }
  const { lat, lon } = p
  if (lat != null && lon != null && Number.isFinite(lat) && Number.isFinite(lon)) {
    return { name, id: `A=2@O=${name}@X=${micro(lon)}@Y=${micro(lat)}@`, type: 'ADR' }
  }
  return { name }
}

/**
 * The booking search of bahn.de from `from` to `to`, departing at `dep`
 * (epoch seconds), started right away. Class, travellers and BahnCards are left
 * to bahn.de, which keeps those of a signed-in customer.
 */
export function bahnBookingUrl(from: TicketPlace, to: TicketPlace, dep: number): string {
  const s = searchPlace(from)
  const z = searchPlace(to)
  const params: [string, string | undefined][] = [
    ['sts', 'true'],
    ['so', s.name],
    ['zo', z.name],
    ['soid', s.id],
    ['zoid', z.id],
    ['sot', s.type],
    ['zot', z.type],
    ['soei', s.eva],
    ['zoei', z.eva],
    ['hd', germanLocalTime(dep)],
    ['hza', 'D'],
  ]
  const fragment = params
    .filter((p): p is [string, string] => p[1] !== undefined)
    // as bahn.de writes it: encoded values, but the colons of the time left as they are
    .map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%3A/gi, ':')}`)
    .join('&')
  return `${BAHN_SEARCH}#${fragment}`
}
