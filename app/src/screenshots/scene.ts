import type { StopTile, TripDetails, VehicleTile } from '@shared/types'
import data from './data/scene.json'

/** Vehicles, stations and the train the store screenshots check in on, as the live API served them (`npm run screenshots:record`). */
export interface SceneData {
  /** the city the data comes from */
  name: string
  recordedAt: number
  /** the moment the screenshots show (epoch seconds) */
  time: number
  /** [lon, lat] */
  center: [number, number]
  /** by "z/x/y" */
  vehicleTiles: Record<string, VehicleTile>
  stopTiles: Record<string, StopTile>
  /** the train you are on: checked in at `boardIndex`, getting off at `alightIndex` */
  hero: Ride
  /** where the journey goes on after the hero, null = it ends there */
  connection: Ride | null
}

export interface Ride {
  trip: TripDetails
  boardIndex: number
  alightIndex: number
}

export const scene = data as unknown as SceneData
