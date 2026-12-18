import type { Position, Trip } from '../types/gps'

export interface LiveTrip extends Trip {
  last_position_id: number
}

const PAGE_SIZE = 2000

export async function fetchTrips(signal?: AbortSignal): Promise<LiveTrip[]> {
  const response = await fetch('/api/trips', {
    cache: 'no-store',
    ...(signal ? { signal } : {}),
  })
  if (!response.ok) throw new Error('HTTP ' + response.status)
  return await response.json() as LiveTrip[]
}

export async function fetchPositionPages(
  tripId: number,
  options: { after?: number; until?: number; signal?: AbortSignal } = {},
): Promise<Position[]> {
  let after = options.after ?? 0
  const until = options.until
  const positions: Position[] = []

  if (until !== undefined && after >= until) return positions

  while (true) {
    const query = new URLSearchParams({
      after: String(after),
      limit: String(PAGE_SIZE),
    })
    if (until !== undefined) query.set('until', String(until))

    const response = await fetch('/api/trips/' + tripId + '/positions?' + query, {
      cache: 'no-store',
      ...(options.signal ? { signal: options.signal } : {}),
    })

    if (!response.ok) throw new Error('HTTP ' + response.status)

    const page = await response.json() as Position[]
    if (!Array.isArray(page)) throw new Error('Ogiltigt positionssvar')
    if (!page.length) break

    let previousId = after
    for (const position of page) {
      if (!Number.isSafeInteger(position.id) || position.id <= previousId) {
        throw new Error('Ogiltig positionsordning från API')
      }
      previousId = position.id
      positions.push(position)
    }
    after = previousId

    if (page.length < PAGE_SIZE || (until !== undefined && after >= until)) break
  }

  return positions
}
