import type { TelemetryPosition } from '../types/gps'

export interface RunPoint {
  seconds: number
  speed: number
  g: number | null
}

export interface AccelerationRun {
  id: string
  tripId: number
  startTime: number
  duration: number
  averageG: number
  maxG: number | null
  points: RunPoint[]
}

interface Sample {
  time: number
  speed: number
  g: number | null
}

const MAX_GAP_MS = 1000
const MAX_RUN_MS = 30000
const MAX_HDOP = 5
const STOP_SPEED = 1
const GRAVITY = 9.80665

function sample(p: TelemetryPosition): Sample | null {
  if (
    p.recorded_at === null ||
    !Number.isFinite(p.recorded_at) ||
    p.speed === null ||
    !Number.isFinite(p.speed) ||
    p.speed < 0 ||
    p.hdop === null ||
    !Number.isFinite(p.hdop) ||
    p.hdop <= 0 ||
    p.hdop > MAX_HDOP
  ) return null

  return {
    time: p.recorded_at,
    speed: p.speed,
    g: p.acceleration !== null && Number.isFinite(p.acceleration)
      ? p.acceleration
      : null,
  }
}

function interpolate(a: Sample, b: Sample, speed: number): Sample {
  const ratio = (speed - a.speed) / (b.speed - a.speed)

  return {
    time: a.time + ratio * (b.time - a.time),
    speed,
    g: a.g !== null && b.g !== null
      ? a.g + (b.g - a.g) * ratio
      : null,
  }
}

export function findAccelerationRuns(
  tripId: number,
  positions: TelemetryPosition[],
  startSpeed: number,
  endSpeed: number,
): AccelerationRun[] {
  if (startSpeed < 0 || endSpeed <= startSpeed || endSpeed <= STOP_SPEED) return []

  const sorted = [...positions]
    .filter(p => p.recorded_at !== null && Number.isFinite(p.recorded_at))
    .sort((a, b) => a.recorded_at! - b.recorded_at!)

  const runs: AccelerationRun[] = []
  let previous: Sample | null = null
  let start: Sample | null = null
  let samples: Sample[] = []
  const threshold = startSpeed === 0 ? STOP_SPEED : startSpeed

  for (const position of sorted) {
    const current = sample(position)

    if (
      !current ||
      !previous ||
      current.time <= previous.time ||
      current.time - previous.time > MAX_GAP_MS
    ) {
      previous = current
      start = null
      samples = []
      continue
    }

    if (
      start &&
      (current.time - start.time > MAX_RUN_MS || current.speed < threshold)
    ) {
      start = null
      samples = []
    }

    if (!start && previous.speed <= threshold && current.speed > threshold) {
      // GPS drifts near standstill. A 0-start is the last sample <= 1 km/h.
      start = startSpeed === 0
        ? previous
        : interpolate(previous, current, startSpeed)
      samples = [start]
    }

    if (start) {
      if (current.speed >= endSpeed && previous.speed < endSpeed) {
        const finish = interpolate(previous, current, endSpeed)
        const duration = (finish.time - start.time) / 1000

        if (duration > 0) {
          samples.push(finish)
          const validG = samples.flatMap(s => s.g === null ? [] : [s.g])

          runs.push({
            id: tripId + ':' + start.time,
            tripId,
            startTime: start.time,
            duration,
            averageG: (endSpeed - start.speed) / 3.6 / duration / GRAVITY,
            maxG: validG.length ? Math.max(...validG) : null,
            points: samples.map(s => ({
              seconds: (s.time - start!.time) / 1000,
              speed: s.speed,
              g: s.g,
            })),
          })
        }

        start = null
        samples = []
      } else {
        samples.push(current)
      }
    }

    previous = current
  }

  return runs
}
