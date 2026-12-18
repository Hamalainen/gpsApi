import type { Position } from '../types/gps'

export interface GatePoint {
  latitude: number
  longitude: number
}

export interface FinishGate {
  a: GatePoint
  b: GatePoint
}

export interface GateCrossing extends GatePoint {
  time: number
  direction: 1 | -1
  segment: number
}

export interface Lap {
  number: number
  start: GateCrossing
  finish: GateCrossing
  duration: number
  uncertain: boolean
}

export interface LapOptions {
  minLapSeconds?: number
  sameDirection?: boolean
}

const EARTH_RADIUS = 6371000
const MAX_GAP_MS = 2000
const MAX_HDOP = 5
const MIN_SPEED_KMH = 3
const EPSILON = 0.000001

interface XY { x: number; y: number }

function radians(value: number) {
  return value * Math.PI / 180
}

function longitudeDelta(value: number, origin: number) {
  return ((value - origin + 540) % 360) - 180
}

function projection(gate: FinishGate) {
  const scale = Math.cos(radians((gate.a.latitude + gate.b.latitude) / 2))
  return (p: GatePoint): XY => ({
    x: EARTH_RADIUS * radians(longitudeDelta(p.longitude, gate.a.longitude)) * scale,
    y: EARTH_RADIUS * radians(p.latitude - gate.a.latitude),
  })
}

function cross(a: XY, b: XY) {
  return a.x * b.y - a.y * b.x
}

function side(value: number): number {
  return Math.abs(value) < EPSILON ? 0 : Math.sign(value)
}

export function validGatePoint(p: unknown): p is GatePoint {
  if (!p || typeof p !== 'object') return false
  const point = p as GatePoint
  return Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180
}

export function gateLength(gate: FinishGate) {
  const p = projection(gate)(gate.b)
  return Math.hypot(p.x, p.y)
}

export function validGate(value: unknown): value is FinishGate {
  if (!value || typeof value !== 'object') return false
  const g = value as FinishGate
  return validGatePoint(g.a) && validGatePoint(g.b) && gateLength(g) >= 3
}

function validFix(p: Position) {
  return validGatePoint(p) &&
    p.recorded_at !== null && Number.isFinite(p.recorded_at) &&
    p.hdop !== null && Number.isFinite(p.hdop) &&
    p.hdop > 0 && p.hdop <= MAX_HDOP
}

export function analyzeLaps(
  positions: Position[],
  gate: FinishGate | null,
  options: LapOptions = {},
): { crossings: GateCrossing[]; laps: Lap[] } {
  const crossings: GateCrossing[] = []
  const laps: Lap[] = []
  if (!gate || !validGate(gate)) return { crossings, laps }

  const minLapMs = Math.max(0, options.minLapSeconds ?? 10) * 1000
  const sameDirection = options.sameDirection ?? true
  const project = projection(gate)
  const line = project(gate.b)

  const sorted = [...positions]
    .filter(p => p.recorded_at !== null && Number.isFinite(p.recorded_at))
    .sort((a, b) => a.recorded_at! - b.recorded_at!)

  let previous: Position | null = null
  let lastNonzeroSide = 0
  let segment = 0
  let direction: 1 | -1 | null = null

  for (const p of sorted) {
    if (!validFix(p)) {
      previous = null
      lastNonzeroSide = 0
      segment++
      continue
    }

    const currentXY = project(p)
    const currentSide = side(cross(line, currentXY))

    if (!previous) {
      previous = p
      lastNonzeroSide = currentSide
      continue
    }

    const dt = p.recorded_at! - previous.recorded_at!
    if (dt <= 0 || dt > MAX_GAP_MS) {
      segment++
      previous = p
      lastNonzeroSide = currentSide
      continue
    }

    const prevXY = project(previous)
    const prevSide = side(cross(line, prevXY))
    const effectivePrevSide = prevSide || lastNonzeroSide

    // A sample exactly on the line is only counted once the next off-line
    // sample confirms a side change. Merely touching the line does not count.
    if (effectivePrevSide && currentSide && effectivePrevSide !== currentSide) {
      const travel: XY = {
        x: currentXY.x - prevXY.x,
        y: currentXY.y - prevXY.y,
      }
      const denominator = cross(travel, line)

      if (Math.abs(denominator) > EPSILON) {
        const toOrigin = { x: -prevXY.x, y: -prevXY.y }
        const t = cross(toOrigin, line) / denominator
        const u = cross(toOrigin, travel) / denominator
        const speed = previous.speed !== null && p.speed !== null &&
          Number.isFinite(previous.speed) && Number.isFinite(p.speed)
          ? (previous.speed + p.speed) / 2
          : Math.hypot(travel.x, travel.y) / (dt / 1000) * 3.6

        // t is along the GPS segment; u is along the finite gate.
        if (t >= -EPSILON && t <= 1 + EPSILON && u >= -EPSILON && u <= 1 + EPSILON &&
            speed >= MIN_SPEED_KMH) {
          const fraction = Math.max(0, Math.min(1, t))
          const time = previous.recorded_at! + fraction * dt
          const crossingDirection: 1 | -1 = currentSide > 0 ? 1 : -1
          const last = crossings.at(-1)

          if ((!sameDirection || direction === null || direction === crossingDirection) &&
              (!last || time - last.time >= minLapMs)) {
            const longitude = previous.longitude +
              fraction * longitudeDelta(p.longitude, previous.longitude)
            const crossing: GateCrossing = {
              latitude: previous.latitude + fraction * (p.latitude - previous.latitude),
              longitude: ((longitude + 540) % 360) - 180,
              time,
              direction: crossingDirection,
              segment,
            }

            if (direction === null) direction = crossingDirection
            crossings.push(crossing)

            if (last) {
              laps.push({
                number: laps.length + 1,
                start: last,
                finish: crossing,
                duration: (time - last.time) / 1000,
                uncertain: last.segment !== crossing.segment,
              })
            }
          }
        }
      }
    }

    previous = p
    if (currentSide) lastNonzeroSide = currentSide
  }

  return { crossings, laps }
}

export function formatLapTime(seconds: number) {
  const millis = Math.max(0, Math.round(seconds * 100) * 10)
  const minutes = Math.floor(millis / 60000)
  const rest = (millis % 60000) / 1000
  return minutes + ':' + rest.toFixed(2).padStart(5, '0')
}
