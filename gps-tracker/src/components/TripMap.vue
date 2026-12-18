<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { Position } from '../types/gps'
import {
  analyzeLaps,
  formatLapTime,
  gateLength,
  validGate,
  validGatePoint,
} from '../utils/laps'
import type { FinishGate, GatePoint, Lap } from '../utils/laps'

const props = defineProps<{
  tripId: number | null
  positions: Position[]
  selectedPosition?: Position | null
}>()

const emit = defineEmits<{
  lapSelected: [lap: Lap | null]
}>()

const mapElement = ref<HTMLDivElement | null>(null)
const locked = ref(false)
const drawing = ref(false)
const draft = ref<GatePoint | null>(null)
const gate = ref<FinishGate | null>(null)
const lastGate = ref<FinishGate | null>(null)
const error = ref('')
const minLapSeconds = ref(10)
const sameDirection = ref(true)
const selectedLapNumber = ref<number | null>(null)

const analysis = computed(() => analyzeLaps(props.positions, gate.value, {
  minLapSeconds: minLapSeconds.value,
  sameDirection: sameDirection.value,
}))

const selectedLap = computed(() =>
  analysis.value.laps.find(l => l.number === selectedLapNumber.value) ?? null,
)

const fastest = computed(() =>
  analysis.value.laps.filter(l => !l.uncertain)
    .reduce<Lap | null>((best, lap) => !best || lap.duration < best.duration ? lap : best, null),
)

const gateMeters = computed(() => gate.value ? gateLength(gate.value) : 0)

const STORAGE_KEY = 'gps-tracker:finish-gate:'
let map: L.Map | undefined
let route: L.Polyline | undefined
let marker: L.CircleMarker | undefined
let gateLayers: L.LayerGroup | undefined
let lapRoute: L.Polyline | undefined
let resizeObserver: ResizeObserver | undefined
let fittedTripId: number | null = null

function coordinates(p: GatePoint): L.LatLngTuple {
  return [p.latitude, p.longitude]
}

function readGate(key: string) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY + key)
    if (!raw) return null
    const saved: unknown = JSON.parse(raw)
    return validGate(saved) ? saved : null
  } catch {
    return null
  }
}

function loadTripGate() {
  drawing.value = false
  draft.value = null
  selectedLapNumber.value = null
  error.value = ''
  gate.value = props.tripId === null ? null : readGate(String(props.tripId))
  lastGate.value = readGate('last')
  applyLock()
}

function saveGate(value: FinishGate | null) {
  gate.value = value
  selectedLapNumber.value = null
  error.value = ''

  try {
    if (props.tripId !== null) {
      const key = STORAGE_KEY + props.tripId
      if (value) localStorage.setItem(key, JSON.stringify(value))
      else localStorage.removeItem(key)
    }
    if (value) {
      lastGate.value = value
      localStorage.setItem(STORAGE_KEY + 'last', JSON.stringify(value))
    }
  } catch {
    error.value = 'Mållinjen fungerar men kunde inte sparas i webbläsaren.'
  }
}

function startDrawing() {
  drawing.value = true
  draft.value = null
  error.value = ''
  applyLock()
}

function cancelDrawing() {
  drawing.value = false
  draft.value = null
  error.value = ''
  applyLock()
}

function clearGate() {
  cancelDrawing()
  saveGate(null)
}

function reuseGate() {
  if (!lastGate.value) return
  cancelDrawing()
  saveGate(lastGate.value)
}

function handleMapClick(event: L.LeafletMouseEvent) {
  if (!drawing.value) return
  const point: GatePoint = {
    latitude: event.latlng.lat,
    longitude: event.latlng.lng,
  }

  if (!draft.value) {
    draft.value = point
    error.value = ''
    return
  }

  const next = { a: draft.value, b: point }
  if (!validGate(next)) {
    error.value = 'Välj den andra punkten minst 3 meter från den första.'
    return
  }

  cancelDrawing()
  saveGate(next)
}

function selectLap(lap: Lap | null) {
  selectedLapNumber.value = lap?.number ?? null
}

function updateRoute() {
  if (!map) return
  route?.remove()
  route = undefined

  const points = props.positions.filter(validGatePoint).map(coordinates)

  if (!points.length) {
    updateMarker()
    updateLapRoute()
    return
  }

  route = L.polyline(points, {
    color: '#3b82f6',
    weight: 4,
  }).addTo(map)

  // Fit only when first opening a trip, not when new points arrive.
  if (fittedTripId !== props.tripId) {
    const first = points[0]
    if (points.length === 1 && first) map.setView(first, 17)
    else map.fitBounds(route.getBounds(), { padding: [24, 24], maxZoom: 18 })
    fittedTripId = props.tripId
  }

  updateLapRoute()
  updateGateLayers()
  updateMarker()
}

function updateMarker() {
  if (!map) return
  const position = props.selectedPosition

  if (!position || !validGatePoint(position)) {
    marker?.remove()
    marker = undefined
    return
  }

  if (marker) marker.setLatLng(coordinates(position))
  else {
    marker = L.circleMarker(coordinates(position), {
      radius: 8,
      color: '#fff',
      weight: 2,
      fillColor: '#f97316',
      fillOpacity: 1,
      interactive: false,
    }).addTo(map)
  }

  marker.bringToFront()
}

function updateGateLayers() {
  if (!map || !gateLayers) return
  gateLayers.clearLayers()

  const current = gate.value

  if (current && !drawing.value) {
    L.polyline([coordinates(current.a), coordinates(current.b)], {
      color: '#fff', weight: 9, opacity: .9, interactive: false,
    }).addTo(gateLayers)

    L.polyline([coordinates(current.a), coordinates(current.b)], {
      color: '#f59e0b', weight: 5, dashArray: '9 6', interactive: false,
    }).addTo(gateLayers)

    for (const [label, point] of [['A', current.a], ['B', current.b]] as const) {
      L.circleMarker(coordinates(point), {
        radius: 5, color: '#fff', weight: 2, fillColor: '#f59e0b',
        fillOpacity: 1, interactive: false,
      }).bindTooltip(label, { permanent: true, direction: 'top' }).addTo(gateLayers)
    }

    for (const crossing of analysis.value.crossings) {
      L.circleMarker(coordinates(crossing), {
        radius: 4, color: '#fff', weight: 1, fillColor: '#22c55e',
        fillOpacity: 1, interactive: false,
      }).addTo(gateLayers)
    }
  }

  if (drawing.value && draft.value) {
    L.circleMarker(coordinates(draft.value), {
      radius: 6, color: '#fff', weight: 2, fillColor: '#f59e0b',
      fillOpacity: 1, interactive: false,
    }).bindTooltip('A', { permanent: true, direction: 'top' }).addTo(gateLayers)
  }
  marker?.bringToFront()
}

function updateLapRoute() {
  lapRoute?.remove()
  lapRoute = undefined
  const lap = selectedLap.value
  if (!map || !lap) return

  const points = props.positions
    .filter(p => p.recorded_at !== null &&
      p.recorded_at > lap.start.time && p.recorded_at < lap.finish.time &&
      validGatePoint(p))
    .sort((a, b) => a.recorded_at! - b.recorded_at!)
    .map(coordinates)

  lapRoute = L.polyline([
    coordinates(lap.start), ...points, coordinates(lap.finish),
  ], {
    color: '#22c55e',
    weight: 5,
    opacity: .95,
    dashArray: lap.uncertain ? '7 5' : undefined,
    interactive: false,
  }).addTo(map)

  updateGateLayers()
}

function applyLock() {
  if (!map) return

  if (locked.value) {
    map.dragging.disable()
    map.touchZoom.disable()
    map.boxZoom.disable()
  } else {
    map.dragging.enable()
    map.touchZoom.enable()
    map.boxZoom.enable()
  }

  if (locked.value || drawing.value) map.doubleClickZoom.disable()
  else map.doubleClickZoom.enable()
}

function toggleLock() {
  locked.value = !locked.value
  applyLock()
}

function fitRoute() {
  if (map && route) {
    map.fitBounds(route.getBounds(), {
      padding: [24, 24],
      maxZoom: 18,
    })
  }
}

onMounted(() => {
  if (!mapElement.value) return

  locked.value = window.matchMedia('(pointer: coarse), (max-width: 900px)').matches
  map = L.map(mapElement.value, {
    scrollWheelZoom: false,
    dragging: !locked.value,
    touchZoom: !locked.value,
    doubleClickZoom: !locked.value,
    boxZoom: !locked.value,
  }).setView([62.6, 17.0], 10)

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  }).addTo(map)

  gateLayers = L.layerGroup().addTo(map)
  map.on('click', handleMapClick)
  loadTripGate()
  applyLock()
  updateRoute()
  updateGateLayers()

  resizeObserver = new ResizeObserver(() => map?.invalidateSize({ pan: false }))
  resizeObserver.observe(mapElement.value)
})

watch(() => props.tripId, () => {
  fittedTripId = null
  loadTripGate()
}, { flush: 'pre' })
watch(() => props.positions, updateRoute, { flush: 'post' })
watch(() => props.selectedPosition, updateMarker, { flush: 'post' })
watch([gate, draft, drawing, analysis], updateGateLayers, { flush: 'post' })
watch([minLapSeconds, sameDirection], () => { selectedLapNumber.value = null })
watch(selectedLap, (lap, previous) => {
  if (lap?.start.time !== previous?.start.time ||
      lap?.finish.time !== previous?.finish.time ||
      lap?.uncertain !== previous?.uncertain) {
    emit('lapSelected', lap)
  }
  updateLapRoute()
}, { flush: 'post' })

onUnmounted(() => {
  resizeObserver?.disconnect()
  map?.off('click', handleMapClick)
  map?.remove()
  map = undefined
  route = undefined
  marker = undefined
  gateLayers = undefined
  lapRoute = undefined
})
</script>

<template>
  <section class="map-panel" aria-label="Karta och varvtider">
    <div class="panel-header">
      <h2>Karta</h2>
      <div class="map-actions">
        <button type="button" :disabled="!positions.length" @click="fitRoute">
          Visa hela
        </button>
        <button type="button" :aria-pressed="!locked" @click="toggleLock">
          {{ locked ? 'Aktivera karta' : 'Lås karta' }}
        </button>
      </div>
    </div>

    <div class="gate-actions">
      <button
        v-if="!drawing"
        type="button"
        class="gate-button"
        :disabled="!positions.length"
        @click="startDrawing"
      >
        {{ gate ? 'Ändra mållinje' : 'Sätt mållinje' }}
      </button>
      <button v-else type="button" @click="cancelDrawing">Avbryt</button>
      <button v-if="!gate && lastGate && !drawing" type="button" @click="reuseGate">
        Använd senaste mållinje
      </button>
      <button v-if="gate && !drawing" type="button" @click="clearGate">Ta bort linje</button>
    </div>

    <p v-if="drawing" class="instruction" role="status">
      {{ draft ? 'Tryck på andra sidan av spåret (punkt B).' : 'Tryck på ena sidan av spåret (punkt A).' }}
    </p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>

    <div class="map-viewport">
      <div
        ref="mapElement"
        class="trip-map"
        :class="{ 'map-locked': locked, 'drawing-gate': drawing }"
      ></div>
    </div>

    <p v-if="locked && !drawing" class="map-hint">
      Kartan är låst så att du kan scrolla sidan.
    </p>

    <section v-if="gate" class="lap-panel" aria-label="Varvtider">
      <div class="lap-heading">
        <h2>Varvtider</h2>
        <span>{{ gateMeters.toFixed(1) }} m mållinje</span>
      </div>

      <div class="lap-settings">
        <label>
          Minsta varvtid
          <select v-model.number="minLapSeconds">
            <option :value="5">5 s</option>
            <option :value="10">10 s</option>
            <option :value="20">20 s</option>
            <option :value="30">30 s</option>
            <option :value="60">60 s</option>
          </select>
        </label>
        <label>
          Riktning
          <select v-model="sameDirection">
            <option :value="true">Samma som första</option>
            <option :value="false">Båda riktningar</option>
          </select>
        </label>
      </div>

      <div class="lap-summary">
        <div><small>Passeringar</small><strong>{{ analysis.crossings.length }}</strong></div>
        <div><small>Varv</small><strong>{{ analysis.laps.length }}</strong></div>
        <div><small>Bästa varv</small><strong class="best">{{ fastest ? formatLapTime(fastest.duration) : '–' }}</strong></div>
      </div>

      <p v-if="!analysis.laps.length" class="map-hint">
        Minst två giltiga passeringar krävs för ett varv. Placera linjen tvärs över spåret.
      </p>

      <div v-else class="lap-list">
        <button type="button" :aria-pressed="selectedLapNumber === null" :class="{ active: selectedLapNumber === null }" @click="selectLap(null)">
          Hela körningen
        </button>
        <button
          v-for="lap in analysis.laps"
          :key="lap.number"
          type="button"
          class="lap-row"
          :class="{ active: selectedLapNumber === lap.number }"
          :aria-pressed="selectedLapNumber === lap.number"
          @click="selectLap(lap)"
        >
          <span>
            Varv {{ lap.number }}
            <small v-if="lap.uncertain" class="uncertain">GPS-lucka</small>
            <small v-else-if="fastest?.number === lap.number" class="best">Bäst</small>
          </span>
          <strong>{{ formatLapTime(lap.duration) }}</strong>
        </button>
      </div>

      <p class="map-hint">
        Första passeringen startar tiden. Varv med GPS-luckor markeras som osäkra.
        Linjen sparas i den här webbläsaren.
      </p>
    </section>
  </section>
</template>

<style scoped>
.map-panel {
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: #1e293b;
  padding: 14px;
  border-radius: 12px;
  overflow: hidden;
}

.panel-header, .lap-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-height: 36px;
  margin-bottom: 12px;
}

h2 { font-size: 20px; margin: 0; }

.map-actions, .gate-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.gate-actions {
  position: relative;
  z-index: 2;
  flex-shrink: 0;
  min-height: 36px;
  margin-bottom: 12px;
}

.panel-header,
.instruction,
.error {
  position: relative;
  z-index: 2;
  flex-shrink: 0;
}

button {
  background: #334155;
  color: #f8fafc;
  border: 1px solid #475569;
  border-radius: 6px;
  padding: 6px 10px;
  font-size: 12px;
  cursor: pointer;
}

button:disabled { opacity: .5; cursor: not-allowed; }
button.gate-button { background: #b45309; border-color: #f59e0b; }

/* Clip Leaflet's absolute tile/pane layers to a separate layout box. */
.map-viewport {
  position: relative;
  isolation: isolate;
  flex: 0 0 auto;
  width: 100%;
  min-width: 0;
  height: var(--panel-height, 600px);
  overflow: hidden;
  border-radius: 8px;
  z-index: 0;
  background: #e2e8f0;
}

.trip-map {
  position: relative !important;
  inset: auto !important;
  display: block;
  width: 100% !important;
  height: 100% !important;
  overflow: hidden !important;
  z-index: 0;
  color-scheme: light;
  background: #e2e8f0;
}

.trip-map.map-locked { touch-action: pan-y; }
.trip-map.drawing-gate { cursor: crosshair; }
.map-hint { color: #94a3b8; font-size: 12px; margin: 8px 0 0; }
.instruction { font-size: 13px; color: #fde68a; margin: 0 0 10px; }
.error { font-size: 13px; color: #f87171; }

.lap-panel { margin-top: 16px; }
.lap-heading span { font-size: 12px; color: #94a3b8; }
.lap-settings { display: flex; flex-wrap: wrap; gap: 10px; }
.lap-settings label {
  display: flex; flex: 1 1 110px; min-width: 0; flex-direction: column;
  gap: 4px; color: #cbd5e1; font-size: 12px;
}
.lap-settings select {
  min-width: 0; width: 100%; padding: 8px;
  color: #f8fafc; background: #0f172a; border: 1px solid #475569;
  border-radius: 6px; font-size: 16px;
}
.lap-summary {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px; margin: 12px 0;
}
.lap-summary div {
  padding: 10px; background: #0f172a; border-radius: 8px;
  display: flex; flex-direction: column; gap: 5px;
}
.lap-summary small { color: #94a3b8; font-size: 12px; }
.lap-summary strong { font-size: 18px; font-variant-numeric: tabular-nums; }
.best { color: #4ade80; }
.uncertain { color: #fbbf24; }
.lap-list { display: flex; flex-direction: column; gap: 5px; max-height: 300px; overflow-y: auto; }
.lap-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; text-align: left; min-height: 38px; }
.lap-row small { margin-left: 6px; }
.lap-list button.active { border-color: #4ade80; background: #234136; }
.lap-row strong { font-size: 15px; font-variant-numeric: tabular-nums; }

@media (max-width: 900px) {
  .map-viewport { height: clamp(320px, 48dvh, 460px); }
}
@media (max-width: 560px) {
  .map-panel { padding: 10px; }
  button { min-height: 40px; }
  .lap-summary div { padding: 8px; }
  .lap-summary strong { font-size: 16px; }
}
</style>
