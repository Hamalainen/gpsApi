export interface Trip {
  id: number
  started_at: string
  ended_at: string
  position_count: number
}

export interface Position {
  id: number
  latitude: number
  longitude: number
  speed: number | null
  altitude: number | null
  satellites: number | null
  created_at: string
  recorded_at: number | null
  hdop: number | null
  course: number | null
}
export interface TelemetryPosition extends Position {
  acceleration: number | null
  lateralAcceleration: number | null
}