import type { Position, TelemetryPosition } from '../types/gps'
const MIN_SPEED = 2 // km/h
const MAX_HDOP = 5
const MAX_TIME_GAP = 1000 // ms
const GRAVITY = 9.80665 // m/s²

export function isValidPosition(position: Position): boolean {
  return (
    position.recorded_at !== null &&
    position.speed !== null &&
    position.hdop !== null &&
    position.hdop > 0 &&
    position.hdop <= MAX_HDOP
  )
}
export function calculateAcceleration(
  previous: Position,
  current: Position,
): number | null {
  if (!isValidPosition(previous) || !isValidPosition(current)) {
    return null
  }

  const deltaTime =
    (current.recorded_at! - previous.recorded_at!) / 1000

  if (deltaTime <= 0 || deltaTime > MAX_TIME_GAP / 1000) {
    return null
  }

  const previousSpeed =
    previous.speed! < MIN_SPEED ? 0 : previous.speed! / 3.6

  const currentSpeed =
    current.speed! < MIN_SPEED ? 0 : current.speed! / 3.6

  const acceleration = (currentSpeed - previousSpeed) / deltaTime

  return acceleration / GRAVITY
}
export function calculateLateralAcceleration(
  previous: Position,
  current: Position,
): number | null {
  if (!isValidPosition(previous) || !isValidPosition(current)) {
    return null
  }

  if (previous.course === null || current.course === null) {
    return null
  }

  if (previous.speed! < MIN_SPEED || current.speed! < MIN_SPEED) {
    return null
  }

  const deltaTime =
    (current.recorded_at! - previous.recorded_at!) / 1000

  if (deltaTime <= 0 || deltaTime > MAX_TIME_GAP / 1000) {
    return null
  }

  const deltaCourse =
    ((current.course - previous.course + 540) % 360) - 180

  const angularVelocity =
    (deltaCourse * Math.PI / 180) / deltaTime

  const speed =
    (previous.speed! + current.speed!) / 2 / 3.6

  return (speed * angularVelocity) / GRAVITY
}
const SMOOTHING_WINDOW = 5

export function smoothValues(
  values: (number | null)[],
  windowSize = SMOOTHING_WINDOW,
): (number | null)[] {
  return values.map((value, index) => {
    if (value === null) {
      return null
    }

    const start = Math.max(0, index - windowSize + 1)
    const window = values.slice(start, index + 1)

    const validValues: number[] = []

    for (const sample of window.reverse()) {
      if (sample === null) {
        break
      }

      validValues.push(sample)
    }

    return (
      validValues.reduce((sum, value) => sum + value, 0) /
      validValues.length
    )
  })
}
export function calculateTelemetry(
  positions: Position[],
): TelemetryPosition[] {
  const acceleration = positions.map((position, index) => {
    const previous = positions[index - 1]

    return previous
      ? calculateAcceleration(previous, position)
      : null
  })

  const lateralAcceleration = positions.map((position, index) => {
    const previous = positions[index - 1]

    return previous
      ? calculateLateralAcceleration(previous, position)
      : null
  })

  const smoothedAcceleration = smoothValues(acceleration)
  const smoothedLateral = smoothValues(lateralAcceleration)

  return positions.map((position, index) => ({
    ...position,
    acceleration: smoothedAcceleration[index] ?? null,
    lateralAcceleration: smoothedLateral[index] ?? null,
  }))
}