/**
 * Facilities of German stations from the DB API Marketplace: what a station
 * offers (StaDa – Station Data) and whether its elevators and escalators run
 * (FaSta – Facility Status). Transitous knows none of this.
 *
 * Both APIs know a station by its StaDa number. A stop of Transitous has a
 * DHID (see `stopPlaceDhid`); the boards of OpenBoards name the StaDa number of
 * a stop place by its DHID. When the board does not (no trains in the window),
 * StaDa is searched by the town of the stop and the station nearest to it is
 * taken, if one is close enough. Without a match the stop has no facilities,
 * never those of another station.
 *
 * Uses the same credentials as OpenBoards (DB_CLIENT_ID, DB_API_KEY); the
 * application needs StaDa and FaSta subscribed in the marketplace too.
 */

import { distance } from '../../shared/geo'
import type { EquipmentState, StationEquipment, StationFacilities, StationHours, StationService } from '../../shared/types'
import type { OpenBoardsAuth } from './openBoards'

const STADA = 'https://apis.deutschebahn.com/db-api-marketplace/apis/station-data/v2'
const FASTA = 'https://apis.deutschebahn.com/db-api-marketplace/apis/fasta/v2'

/* ---- what StaDa and FaSta answer (the parts we read) ---- */

interface StadaTime {
  fromTime?: string
  toTime?: string
}

type StadaWeek = Partial<Record<(typeof WEEKDAYS)[number] | 'holiday', StadaTime>>

export interface StadaStation {
  number?: number
  name?: string
  mailingAddress?: { city?: string; zipcode?: string; street?: string }
  hasParking?: boolean
  hasBicycleParking?: boolean
  hasLocalPublicTransport?: boolean
  hasPublicFacilities?: boolean
  hasLockerSystem?: boolean
  hasTaxiRank?: boolean
  hasTravelNecessities?: boolean
  hasSteplessAccess?: string
  hasMobilityService?: string
  hasWiFi?: boolean
  hasTravelCenter?: boolean
  hasRailwayMission?: boolean
  hasDBLounge?: boolean
  hasLostAndFound?: boolean
  hasCarRental?: boolean
  DBinformation?: { availability?: StadaWeek }
  localServiceStaff?: { availability?: StadaWeek }
  szentrale?: { publicPhoneNumber?: string }
  evaNumbers?: { number?: number; isMain?: boolean; geographicCoordinates?: { coordinates?: [number, number] } }[]
}

export interface StadaResult {
  result?: StadaStation[]
}

export interface FastaFacility {
  equipmentnumber?: number
  type?: string
  description?: string
  state?: string
}

export interface FastaStation {
  facilities?: FastaFacility[]
}

/* ---- turning them into what the app shows ---- */

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const

/** "6:00" → "06:00"; null when it is no time. */
function clock(v: string | undefined): string | null {
  const m = v?.trim().match(/^(\d{1,2}):(\d{2})/)
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null
}

export function parseHours(week: StadaWeek | undefined): StationHours[] {
  const out: StationHours[] = []
  WEEKDAYS.forEach((day, i) => {
    const from = clock(week?.[day]?.fromTime)
    const to = clock(week?.[day]?.toTime)
    if (from && to) out.push({ day: i, from, to })
  })
  return out
}

/** StaDa answers "no", "Nein", or how to book it ("Ja, um Voranmeldung … wird gebeten"). */
const offered = (v: string | undefined) => !!v?.trim() && !/^(no|nein|false)$/i.test(v.trim())

export function stationServices(s: StadaStation): StationService[] {
  const has: [StationService, boolean | undefined][] = [
    ['travelCenter', s.hasTravelCenter],
    ['dbInformation', parseHours(s.DBinformation?.availability).length > 0],
    ['localServiceStaff', parseHours(s.localServiceStaff?.availability).length > 0],
    ['mobilityService', offered(s.hasMobilityService)],
    ['railwayMission', s.hasRailwayMission],
    ['dbLounge', s.hasDBLounge],
    ['toilets', s.hasPublicFacilities],
    ['lockers', s.hasLockerSystem],
    ['travelNecessities', s.hasTravelNecessities],
    ['wifi', s.hasWiFi],
    ['parking', s.hasParking],
    ['bicycleParking', s.hasBicycleParking],
    ['taxiRank', s.hasTaxiRank],
    ['carRental', s.hasCarRental],
    ['localTransport', s.hasLocalPublicTransport],
    ['lostAndFound', s.hasLostAndFound],
  ]
  return has.filter(([, v]) => v === true).map(([k]) => k)
}

function stepFree(v: string | undefined): StationFacilities['stepFree'] {
  const s = v?.trim().toLowerCase()
  return s === 'yes' || s === 'partial' || s === 'no' ? s : null
}

function address(a: StadaStation['mailingAddress']): string | null {
  const town = [a?.zipcode?.trim(), a?.city?.trim()].filter(Boolean).join(' ')
  return [a?.street?.trim(), town].filter(Boolean).join(', ') || null
}

const EQUIPMENT_STATE: Record<string, EquipmentState> = { ACTIVE: 'active', INACTIVE: 'inactive' }
const STATE_ORDER: Record<EquipmentState, number> = { inactive: 0, unknown: 1, active: 2 }
const descriptionOrder = new Intl.Collator('de', { numeric: true })

/** Elevators first, then escalators; those out of order first, so they catch the eye. */
export function parseEquipment(station: FastaStation | null): StationEquipment[] {
  const out: StationEquipment[] = []
  for (const f of station?.facilities ?? []) {
    const kind = f.type === 'ELEVATOR' ? 'elevator' : f.type === 'ESCALATOR' ? 'escalator' : null
    if (!kind || f.equipmentnumber === undefined) continue
    out.push({
      id: String(f.equipmentnumber),
      kind,
      description: f.description?.trim() || null,
      state: EQUIPMENT_STATE[f.state ?? ''] ?? 'unknown',
    })
  }
  return out.sort(
    (a, b) =>
      (a.kind === b.kind ? 0 : a.kind === 'elevator' ? -1 : 1) ||
      STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
      descriptionOrder.compare(a.description ?? '', b.description ?? ''),
  )
}

export function buildFacilities(
  stopId: string,
  station: StadaStation | null,
  equipment: StationEquipment[] | null,
  now: number,
): StationFacilities {
  if (!station) {
    return {
      stopId,
      available: false,
      name: null,
      address: null,
      stepFree: null,
      services: [],
      dbInformationHours: [],
      staffHours: [],
      servicePhone: null,
      equipment: null,
      generatedAt: now,
    }
  }
  return {
    stopId,
    available: true,
    name: station.name?.trim() || null,
    address: address(station.mailingAddress),
    stepFree: stepFree(station.hasSteplessAccess),
    services: stationServices(station),
    dbInformationHours: parseHours(station.DBinformation?.availability),
    staffHours: parseHours(station.localServiceStaff?.availability),
    servicePhone: station.szentrale?.publicPhoneNumber?.trim() || null,
    equipment,
    generatedAt: now,
  }
}

/* ---- finding the station of a stop ---- */

/** A station found by name must be this close to the stop. */
const MAX_MATCH_DISTANCE_M = 600

/** "Frankfurt (Main) Hauptbahnhof" → "Frankfurt", "Köln Messe/Deutz" → "Köln": StaDa names stations differently, but starts with the town. */
export function townOf(name: string): string | null {
  const town = name.trim().match(/^[\p{L}\p{N}.'-]+/u)?.[0]
  return town && town.length >= 2 ? town : null
}

/** The station of a StaDa search nearest to the stop (by any of its stop places), if close enough. */
export function nearestStation(stations: StadaStation[], lon: number, lat: number): StadaStation | null {
  let best: StadaStation | null = null
  let bestDistance = MAX_MATCH_DISTANCE_M
  for (const s of stations) {
    for (const eva of s.evaNumbers ?? []) {
      const c = eva.geographicCoordinates?.coordinates
      if (!c || c.length < 2) continue
      const d = distance([c[0], c[1]], [lon, lat])
      if (d <= bestDistance) {
        best = s
        bestDistance = d
      }
    }
  }
  return best
}

/* ---- client ---- */

export class DbApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

/** The free plans allow a few calls a minute; per isolate and API we stay below this and pause after a 429. */
const MAX_CALLS_PER_MINUTE = 40
const DEFAULT_COOLDOWN_SECONDS = 60
const TIMEOUT_MS = 5_000

interface Budget {
  calls: number[]
  cooldownUntil: number
}

const budgets: Record<'stada' | 'fasta', Budget> = {
  stada: { calls: [], cooldownUntil: 0 },
  fasta: { calls: [], cooldownUntil: 0 },
}

/** For tests. */
export function resetDbStationsState() {
  for (const b of Object.values(budgets)) {
    b.calls.length = 0
    b.cooldownUntil = 0
  }
}

export class DbStations {
  constructor(
    private auth: OpenBoardsAuth,
    private fetcher: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  /** GET on one of the APIs; null for 404 (a station the API does not know). */
  private async get<T>(api: 'stada' | 'fasta', url: string): Promise<T | null> {
    const budget = budgets[api]
    const now = Date.now()
    if (now < budget.cooldownUntil) throw new DbApiError(429, 'cooling down')
    while (budget.calls.length && now - budget.calls[0] > 60_000) budget.calls.shift()
    if (budget.calls.length >= MAX_CALLS_PER_MINUTE) throw new DbApiError(429, 'budget used up')
    budget.calls.push(now)
    const res = await this.fetcher(url, {
      headers: { 'DB-Client-ID': this.auth.clientId, 'DB-Api-Key': this.auth.apiKey, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('retry-after'))
      const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 600) : DEFAULT_COOLDOWN_SECONDS
      budget.cooldownUntil = Date.now() + seconds * 1000
      await res.body?.cancel()
      throw new DbApiError(429, 'rate limited')
    }
    if (res.status === 404) {
      await res.body?.cancel()
      return null
    }
    if (!res.ok) {
      await res.body?.cancel()
      throw new DbApiError(res.status, `${api} ${res.status}`)
    }
    return (await res.json()) as T
  }

  /** A station by its StaDa number. */
  async station(number: number): Promise<StadaStation | null> {
    const res = await this.get<StadaResult>('stada', `${STADA}/stations/${number}`)
    return res?.result?.[0] ?? null
  }

  /** The station nearest to a stop, searched by the stop's town. */
  async findStation(name: string, lon: number, lat: number): Promise<StadaStation | null> {
    const town = townOf(name)
    if (!town) return null
    const res = await this.get<StadaResult>('stada', `${STADA}/stations?searchstring=${encodeURIComponent(`${town}*`)}`)
    return nearestStation(res?.result ?? [], lon, lat)
  }

  /** Elevators and escalators of a station; empty when FaSta does not know it. */
  async equipment(number: number): Promise<StationEquipment[]> {
    return parseEquipment(await this.get<FastaStation>('fasta', `${FASTA}/stations/${number}`))
  }
}
