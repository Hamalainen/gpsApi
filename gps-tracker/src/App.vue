
<script setup lang="ts">
import { onMounted, ref } from 'vue'
import TripMap from './components/TripMap.vue'

interface Trip {
  id: number
  started_at: string
  ended_at: string
  position_count: number
}

interface Position {
  id: number
  latitude: number
  longitude: number
  speed: number | null
  altitude: number | null
  satellites: number | null
  created_at: string
}

const trips = ref<Trip[]>([])
const positions = ref<Position[]>([])
const selectedTrip = ref<number | null>(null)
const loading = ref(false)
const error = ref('')

async function loadTrips() {
  try {
    error.value = ''

    const response = await fetch('/api/trips')

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }

    trips.value = await response.json()

    if (trips.value.length && selectedTrip.value === null) {
      await selectTrip(trips.value[0]!.id!)
    }
  } catch (err) {
    error.value = `Kunde inte hämta körningar: ${String(err)}`
  }
}

async function selectTrip(id: number) {
  selectedTrip.value = id
  loading.value = true
  positions.value = []

  try {
    error.value = ''

    const response = await fetch(
      `/api/trips/${id}/positions`,
    )

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }

    positions.value = await response.json()
  } catch (err) {
    error.value = `Kunde inte hämta positioner: ${String(err)}`
  } finally {
    loading.value = false
  }
}

function formatDate(date: string) {
  // SQLite CURRENT_TIMESTAMP saknar tidszonsangivelse.
  const normalized = date.includes('T')
    ? date
    : date.replace(' ', 'T') + 'Z'

  return new Date(normalized).toLocaleString('sv-SE')
}

onMounted(loadTrips)
</script>

<template>
  <div class="app">
    <header>
      <div>
        <h1>GPS Tracker</h1>
        <p>Mina körningar</p>
      </div>

      <button @click="loadTrips">Uppdatera</button>
    </header>

    <main>
      <aside>
        <h2>Körningar</h2>

        <p v-if="!trips.length">
          Inga körningar hittades.
        </p>

        <button
          v-for="trip in trips"
          :key="trip.id"
          class="trip"
          :class="{ active: selectedTrip === trip.id }"
          @click="selectTrip(trip.id)"
        >
          <strong>Körning #{{ trip.id }}</strong>

          <span>{{ formatDate(trip.started_at) }}</span>

          <small>
            {{ trip.position_count }} positioner
          </small>
        </button>
      </aside>

      <section class="content">
        <div class="stats">
          <div>
            <span>GPS-positioner</span>
            <strong>{{ positions.length }}</strong>
          </div>

          <div>
            <span>Maxhastighet</span>
            <strong>
              {{
                positions.length
                  ? Math.max(...positions.map(p => p.speed ?? 0)).toFixed(1)
                  : '0'
              }}
              km/h
            </strong>
          </div>

          <div>
            <span>Satelliter (senaste)</span>
            <strong>
              {{ positions.at(-1)?.satellites ?? '-' }}
            </strong>
          </div>
        </div>

        <p v-if="error" class="error">{{ error }}</p>
        <p v-if="loading">Laddar GPS-positioner...</p>

        <TripMap :positions="positions" />
      </section>
    </main>
  </div>
</template>

<style>
* {
  box-sizing: border-box;
}

body {
  margin: 0;
  font-family: Inter, Arial, sans-serif;
  background: #0f172a;
  color: #f8fafc;
}

button {
  cursor: pointer;
  font: inherit;
}

.app {
  min-height: 100vh;
}

header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 24px;
  border-bottom: 1px solid #334155;
}

h1, h2, p {
  margin-top: 0;
}

header p {
  color: #94a3b8;
  margin-bottom: 0;
}

header button {
  background: #2563eb;
  color: white;
  border: none;
  border-radius: 8px;
  padding: 10px 18px;
}

main {
  display: grid;
  grid-template-columns: 300px minmax(0, 1fr);
  gap: 20px;
  padding: 20px;
}

aside {
  background: #1e293b;
  border-radius: 12px;
  padding: 16px;
}

.trip {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  padding: 16px;
  margin-bottom: 10px;
  text-align: left;
  background: #334155;
  border: 1px solid transparent;
  border-radius: 8px;
  color: white;
}

.trip:hover {
  background: #475569;
}

.trip.active {
  border-color: #60a5fa;
}

.trip span,
.trip small {
  color: #cbd5e1;
}

.content {
  min-width: 0;
}

.stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 16px;
  margin-bottom: 20px;
}

.stats > div {
  background: #1e293b;
  padding: 20px;
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.stats span {
  color: #94a3b8;
  font-size: 14px;
}

.stats strong {
  font-size: 24px;
}

.error {
  color: #f87171;
}

@media (max-width: 800px) {
  main {
    grid-template-columns: 1fr;
  }

  .stats {
    grid-template-columns: 1fr;
  }
}
</style>
