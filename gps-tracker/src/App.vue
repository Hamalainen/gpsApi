<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import TripMap from './components/TripMap.vue'
import TelemetryChart from './components/TelemetryChart.vue'
import AccelerationCompare from './components/AccelerationCompare.vue'
import type { Position } from './types/gps'
import { fetchTrips, fetchPositionPages } from './utils/positionApi'
import type { LiveTrip } from './utils/positionApi'
import { calculateTelemetry } from './utils/telemetry'
import type { Lap } from './utils/laps'
import { formatLapTime } from './utils/laps'

const trips = ref<LiveTrip[]>([])
const positions = ref<Position[]>([])
const selectedTrip = ref<number | null>(null)
const selectedPosition = ref<Position | null>(null)
const selectedLap = ref<Lap | null>(null)
const loading = ref(false)
const error = ref('')
const view = ref<'trip' | 'compare'>('trip')
let request: AbortController | null = null
let loadedTripId: number | null = null
let loadedWatermark = 0

const telemetry = computed(() => calculateTelemetry(positions.value))
const visibleTelemetry = computed(() => {
  const lap = selectedLap.value
  if (!lap) return telemetry.value
  return telemetry.value.filter(p => p.recorded_at !== null &&
    p.recorded_at >= lap.start.time && p.recorded_at <= lap.finish.time)
})

function selectLap(lap: Lap | null) {
  const previous = selectedLap.value
  selectedLap.value = lap
  if (previous?.start.time !== lap?.start.time ||
      previous?.finish.time !== lap?.finish.time) {
    selectedPosition.value = null
  }
}

function setView(next: 'trip' | 'compare') {
  if (view.value !== next) selectLap(null)
  view.value = next
}

const maxSpeed = computed(() =>
  positions.value.reduce(
    (max, p) => Math.max(max, p.speed ?? 0),
    0,
  ),
)

const telemetryStats = computed(() => {
  let maxAcceleration: number | null = null
  let maxBraking: number | null = null
  let maxLateral: number | null = null

  for (const p of telemetry.value) {
    if (p.acceleration !== null) {
      maxAcceleration = Math.max(maxAcceleration ?? 0, p.acceleration)
      maxBraking = Math.max(maxBraking ?? 0, -p.acceleration)
    }

    if (p.lateralAcceleration !== null) {
      maxLateral = Math.max(maxLateral ?? 0, Math.abs(p.lateralAcceleration))
    }
  }

  return { maxAcceleration, maxBraking, maxLateral }
})

function resetPositionState(id: number | null) {
  selectedTrip.value = id
  selectLap(null)
  selectedPosition.value = null
  positions.value = []
  loadedTripId = null
  loadedWatermark = 0
}

async function loadPositions(trip: LiveTrip, signal: AbortSignal) {
  if (selectedTrip.value !== trip.id) resetPositionState(trip.id)

  // A lower watermark means the selected dataset changed unexpectedly.
  const append = loadedTripId === trip.id && trip.last_position_id >= loadedWatermark
  const after = append ? loadedWatermark : 0

  if (append && after === trip.last_position_id) return

  const incoming = await fetchPositionPages(trip.id, {
    after,
    until: trip.last_position_id,
    signal,
  })

  if (signal.aborted || selectedTrip.value !== trip.id) return

  const actualLastId = incoming.at(-1)?.id ?? after

  if (actualLastId !== trip.last_position_id) {
    throw new Error('Positionshämtningen blev ofullständig')
  }

  if (!append) positions.value = incoming
  else if (incoming.length) positions.value = [...positions.value, ...incoming]

  loadedTripId = trip.id
  loadedWatermark = actualLastId
}

async function withRequest(work: (signal: AbortSignal) => Promise<void>) {
  request?.abort()
  const controller = new AbortController()
  request = controller
  loading.value = true
  error.value = ''

  try {
    await work(controller.signal)
  } catch (err) {
    if (!controller.signal.aborted) {
      error.value = 'Kunde inte uppdatera: ' + String(err)
    }
  } finally {
    if (request === controller) {
      request = null
      loading.value = false
    }
  }
}

async function selectTrip(id: number) {
  const trip = trips.value.find(t => t.id === id)
  if (!trip) return

  await withRequest(async signal => {
    if (selectedTrip.value !== id) resetPositionState(id)
    await loadPositions(trip, signal)
  })
}

async function refresh() {
  await withRequest(async signal => {
    const updated = await fetchTrips(signal)
    if (signal.aborted) return
    trips.value = updated

    const current = updated.find(t => t.id === selectedTrip.value)
    const trip = current ?? (selectedTrip.value === null ? updated[0] : undefined)

    if (trip) await loadPositions(trip, signal)
    else if (!updated.length) resetPositionState(null)
    // Keep an older selected trip on screen even after it falls out of the newest 100.
  })
}

function handleTripChange(event: Event) {
  const target = event.target as HTMLSelectElement
  const id = Number(target.value)

  if (Number.isInteger(id) && id > 0) {
    void selectTrip(id)
  }
}

function formatDate(date: string) {
  const normalized = date.includes('T')
    ? date
    : date.replace(' ', 'T') + 'Z'

  return new Date(normalized).toLocaleString('sv-SE')
}

function formatG(value: number | null) {
  return value === null ? '–' : value.toFixed(2) + ' G'
}

onMounted(() => {
  void refresh()
})

onUnmounted(() => {
  request?.abort()
})
</script>

<template>
  <div class="gps-app">
    <header class="gps-header">
      <div>
        <h1>GPS Tracker</h1>
        <p>Mina körningar</p>
      </div>
      <button class="refresh-button" :disabled="loading" @click="refresh()">
        {{ loading ? 'Laddar…' : 'Uppdatera' }}
      </button>
    </header>

    <main class="gps-layout">
      <aside class="trip-sidebar">
        <h2>Körningar</h2>

        <p v-if="!trips.length">
          {{ loading ? 'Laddar körningar…' : 'Inga körningar hittades.' }}
        </p>

        <button
          v-for="trip in trips"
          :key="trip.id"
          class="trip-button"
          :class="{ active: selectedTrip === trip.id }"
          :aria-pressed="selectedTrip === trip.id"
          :disabled="loading"
          @click="selectTrip(trip.id)"
        >
          <strong>Körning #{{ trip.id }}</strong>
          <span>{{ formatDate(trip.started_at) }}</span>
          <small>{{ trip.position_count }} positioner</small>
        </button>
      </aside>

      <section class="gps-content" aria-label="Körningsdata">
        <div class="mobile-trip-picker">
          <label for="trip-select">Körning</label>
          <select
            id="trip-select"
            :value="selectedTrip ?? ''"
            :disabled="loading || !trips.length"
            @change="handleTripChange"
          >
            <option value="" disabled>Välj körning</option>
            <option v-for="trip in trips" :key="trip.id" :value="trip.id">
              #{{ trip.id }} · {{ formatDate(trip.started_at) }} · {{ trip.position_count }} pos.
            </option>
          </select>
        </div>

        <nav class="view-tabs" aria-label="Visningsläge">
          <button :class="{ active: view === 'trip' }" :aria-pressed="view === 'trip'" @click="setView('trip')">Körning</button>
          <button :class="{ active: view === 'compare' }" :aria-pressed="view === 'compare'" @click="setView('compare')">Jämför acceleration</button>
        </nav>

        <p v-if="error" class="error" role="alert">{{ error }}</p>

        <template v-if="view === 'trip'">
        <div class="stats">
          <div class="stat">
            <span>GPS-positioner</span>
            <strong>{{ positions.length }}</strong>
          </div>
          <div class="stat">
            <span>Maxhastighet</span>
            <strong>{{ maxSpeed.toFixed(1) }} <small>km/h</small></strong>
          </div>
          <div class="stat">
            <span>Satelliter (senaste)</span>
            <strong>{{ positions.at(-1)?.satellites ?? '–' }}</strong>
          </div>
          <div class="stat">
            <span>Maxacceleration</span>
            <strong class="acceleration">{{ formatG(telemetryStats.maxAcceleration) }}</strong>
          </div>
          <div class="stat">
            <span>Maxbromskraft</span>
            <strong class="braking">{{ formatG(telemetryStats.maxBraking) }}</strong>
          </div>
          <div class="stat">
            <span>Maximal sidokraft</span>
            <strong class="lateral">{{ formatG(telemetryStats.maxLateral) }}</strong>
          </div>
        </div>

        <p v-if="loading" role="status">Laddar GPS-positioner…</p>

        <div class="map-chart-container">
          <TripMap
            :trip-id="selectedTrip"
            :positions="positions"
            :selected-position="selectedPosition"
            @lap-selected="selectLap"
          />
          <div class="telemetry-column">
            <p v-if="selectedLap" class="lap-indicator">
              Varv {{ selectedLap.number }} · {{ formatLapTime(selectedLap.duration) }}
              <span v-if="selectedLap.uncertain"> · GPS-lucka</span>
            </p>
            <TelemetryChart
              :positions="visibleTelemetry"
              @position-selected="selectedPosition = $event"
            />
          </div>
        </div>
        </template>

        <AccelerationCompare
          v-show="view === 'compare'"
          :trips="trips"
          :active-trip-id="selectedTrip"
        />
      </section>
    </main>
  </div>
</template>

<style>
/* Motverkar även kvarvarande layoutregler från Vites Vue-mall. */
html {
  width: 100%;
  min-width: 0;
  min-height: 100%;
}

body,
#app {
  display: block;
  width: 100%;
  min-width: 0;
  max-width: none;
  min-height: 100vh;
  min-height: 100dvh;
  margin: 0;
  padding: 0;
}

#app {
  grid-template-columns: none;
}

body {
  background: #0f172a;
  color: #f8fafc;
  font-family: Inter, Arial, sans-serif;
  line-height: 1.5;
}
</style>

<style scoped>
.gps-app {
  width: 100%;
  min-width: 0;
  min-height: 100dvh;
  --panel-height: 600px;
}

.gps-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: 20px 24px;
  border-bottom: 1px solid #334155;
}

.gps-header h1 {
  margin: 0 0 4px;
  font-size: 26px;
  line-height: 1.2;
}

.gps-header p {
  margin: 0;
  color: #94a3b8;
}

button {
  cursor: pointer;
  font: inherit;
}

button:disabled, select:disabled {
  cursor: not-allowed;
  opacity: .65;
}

.refresh-button {
  flex-shrink: 0;
  padding: 10px 18px;
  background: #2563eb;
  color: #fff;
  border: 0;
  border-radius: 8px;
}

.gps-layout {
  display: grid;
  grid-template-columns: 260px minmax(0, 1fr);
  align-items: start;
  gap: 20px;
  padding: 20px;
  width: 100%;
  min-width: 0;
}

.trip-sidebar {
  min-width: 0;
  padding: 16px;
  background: #1e293b;
  border-radius: 12px;
  max-height: calc(100dvh - 130px);
  overflow-y: auto;
}

.trip-sidebar h2 {
  margin: 0 0 14px;
  font-size: 20px;
}

.trip-button {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  padding: 13px;
  margin-bottom: 10px;
  text-align: left;
  background: #334155;
  border: 1px solid transparent;
  border-radius: 8px;
  color: #fff;
}

.trip-button.active {
  border-color: #60a5fa;
  background: #293d59;
}

.trip-button span, .trip-button small {
  color: #cbd5e1;
  font-size: 12px;
}

.gps-content {
  width: 100%;
  min-width: 0;
}

.mobile-trip-picker {
  display: none;
}

.view-tabs {
  display: flex;
  gap: 4px;
  padding: 4px;
  background: #1e293b;
  border-radius: 9px;
  margin-bottom: 16px;
}

.view-tabs button {
  flex: 1;
  min-height: 42px;
  border: 0;
  border-radius: 6px;
  color: #cbd5e1;
  background: transparent;
  padding: 8px 12px;
}

.view-tabs button.active {
  background: #2563eb;
  color: white;
}

.stats {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}

.stat {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  padding: 16px;
  background: #1e293b;
  border-radius: 12px;
}

.stat span {
  color: #94a3b8;
  font-size: 13px;
  overflow-wrap: anywhere;
}

.stat strong {
  font-size: clamp(18px, 1.6vw, 26px);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
  line-height: 1.25;
}

.stat strong small {
  font-size: .65em;
}

.acceleration { color: #4ade80; }
.braking, .error { color: #f87171; }
.lateral { color: #c084fc; }

.map-chart-container {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  min-width: 0;
  align-items: start;
}

.telemetry-column {
  min-width: 0;
}

.lap-indicator {
  margin: 0 0 8px;
  padding: 8px 12px;
  border-radius: 8px;
  background: #234136;
  color: #86efac;
  font-size: 14px;
}

.map-chart-container > * {
  min-width: 0;
  margin: 0;
}

@media (max-width: 1350px) {
  .stats {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 1150px) {
  .gps-layout {
    grid-template-columns: 210px minmax(0, 1fr);
    gap: 14px;
    padding: 14px;
  }

  .map-chart-container {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 900px) {
  .gps-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .trip-sidebar {
    display: none;
  }

  .mobile-trip-picker {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 14px;
  }

  .mobile-trip-picker label {
    font-size: 14px;
    color: #cbd5e1;
  }

  .mobile-trip-picker select {
    width: 100%;
    min-width: 0;
    min-height: 44px;
    background: #1e293b;
    color: #f8fafc;
    border: 1px solid #475569;
    border-radius: 8px;
    padding: 10px;
    font: inherit;
    font-size: 16px;
  }

  .gps-app {
    --panel-height: 560px;
  }
}

@media (max-width: 560px) {
  .gps-header {
    padding: 14px 12px;
    flex-wrap: wrap;
  }

  .gps-header h1 {
    font-size: 22px;
  }

  .gps-header p {
    font-size: 13px;
  }

  .refresh-button {
    padding: 9px 12px;
    font-size: 14px;
  }

  .gps-layout {
    padding: 10px;
  }

  .stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .stat {
    padding: 12px;
  }

  .stat strong {
    font-size: 21px;
  }

  .stat span {
    font-size: 12px;
  }

  .map-chart-container {
    gap: 12px;
  }
}
</style>
