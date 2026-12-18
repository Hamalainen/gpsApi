<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { use } from 'echarts/core'
import type { EChartsOption } from 'echarts'
import { CanvasRenderer } from 'echarts/renderers'
import { LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, LegendComponent, DataZoomComponent } from 'echarts/components'
import VChart from 'vue-echarts'
import { calculateTelemetry } from '../utils/telemetry'
import { fetchPositionPages } from '../utils/positionApi'
import type { LiveTrip } from '../utils/positionApi'
import { findAccelerationRuns } from '../utils/accelerationRuns'
import type { TelemetryPosition } from '../types/gps'

use([CanvasRenderer, LineChart, GridComponent, TooltipComponent, LegendComponent, DataZoomComponent])

const props = defineProps<{
  trips: LiveTrip[]
  activeTripId: number | null
}>()

interface LoadedTrip {
  id: number
  label: string
  positions: TelemetryPosition[]
}

const intervals = [
  { id: '0-50', start: 0, end: 50 },
  { id: '0-90', start: 0, end: 90 },
  { id: '0-92', start: 0, end: 92 },
  { id: '0-100', start: 0, end: 100 },
  { id: '40-90', start: 40, end: 90 },
  { id: '40-100', start: 40, end: 100 },
  { id: '60-120', start: 60, end: 120 },
]

const intervalId = ref('40-90')
const interval = computed(() => intervals.find(i => i.id === intervalId.value) ?? intervals[4]!)
const candidateTrip = ref<number | null>(null)
const loadedTrips = ref<LoadedTrip[]>([])
const selectedIds = ref<string[]>([])
const metric = ref<'speed' | 'g'>('speed')
const scrollZoom = ref(false)
const loading = ref(false)
const error = ref('')
const MAX_SELECTED = 8
const colors = ['#60a5fa', '#4ade80', '#f59e0b', '#c084fc', '#f87171', '#22d3ee', '#f472b6', '#a3e635']

watch(() => props.activeTripId, id => {
  if (id !== null) candidateTrip.value = id
}, { immediate: true })

const availableTrips = computed(() =>
  props.trips.filter(t => !loadedTrips.value.some(l => l.id === t.id)),
)

const runs = computed(() => loadedTrips.value.flatMap(trip =>
  findAccelerationRuns(trip.id, trip.positions, interval.value.start, interval.value.end)
    .map((run, index) => ({ ...run, label: trip.label, number: index + 1 })),
))

const selectedRuns = computed(() => runs.value.filter(run => selectedIds.value.includes(run.id)))

function selectFastest() {
  const fastest = new Map<number, (typeof runs.value)[number]>()
  for (const run of runs.value) {
    const current = fastest.get(run.tripId)
    if (!current || run.duration < current.duration) fastest.set(run.tripId, run)
  }
  selectedIds.value = [...fastest.values()].slice(0, MAX_SELECTED).map(r => r.id)
}

watch(intervalId, selectFastest)

async function addTrip() {
  const id = candidateTrip.value
  if (id === null || loading.value || loadedTrips.value.some(t => t.id === id)) return

  error.value = ''
  loading.value = true

  try {
    const selected = props.trips.find(t => t.id === id)
    const received = await fetchPositionPages(id, {
      ...(selected ? { until: selected.last_position_id } : {}),
    })
    const sorted = [...received].sort((a, b) =>
      (a.recorded_at ?? 0) - (b.recorded_at ?? 0),
    )

    loadedTrips.value.push({
      id,
      label: '#' + id,
      positions: calculateTelemetry(sorted),
    })

    const fastest = runs.value.filter(r => r.tripId === id)
      .sort((a, b) => a.duration - b.duration)[0]

    if (fastest && selectedIds.value.length < MAX_SELECTED) {
      selectedIds.value.push(fastest.id)
    }

    candidateTrip.value = availableTrips.value[0]?.id ?? null
  } catch (err) {
    error.value = 'Kunde inte hämta körningen: ' + String(err)
  } finally {
    loading.value = false
  }
}

function removeTrip(id: number) {
  loadedTrips.value = loadedTrips.value.filter(t => t.id !== id)
  const validIds = new Set(runs.value.map(r => r.id))
  selectedIds.value = selectedIds.value.filter(id => validIds.has(id))
  if (candidateTrip.value === null) candidateTrip.value = id
}

function toggleRun(id: string) {
  if (selectedIds.value.includes(id)) {
    selectedIds.value = selectedIds.value.filter(value => value !== id)
  } else if (selectedIds.value.length < MAX_SELECTED) {
    selectedIds.value.push(id)
  }
}

function runLabel(run: (typeof runs.value)[number]) {
  const label = run.label.trim() || '#' + run.tripId
  const id = '#' + run.tripId
  return label + ' · repa ' + run.number + (label === id ? '' : ' (' + id + ')')
}

function colorFor(id: string) {
  return colors[selectedRuns.value.findIndex(r => r.id === id) % colors.length] ?? '#94a3b8'
}

function formatTime(ms: number) {
  return new Date(ms).toLocaleTimeString('sv-SE')
}

const option = computed<EChartsOption>(() => ({
  animation: false,
  color: colors,
  textStyle: { color: '#cbd5e1' },
  tooltip: {
    trigger: 'axis',
    triggerOn: 'mousemove|click|mousewheel',
    confine: true,
    valueFormatter: value => typeof value === 'number'
      ? value.toFixed(metric.value === 'speed' ? 1 : 2) + (metric.value === 'speed' ? ' km/h' : ' G')
      : '–',
  },
  legend: { type: 'scroll', bottom: 4, textStyle: { color: '#cbd5e1' } },
  grid: { top: 38, left: 56, right: 20, bottom: 112 },
  dataZoom: [
    {
      id: 'compare-inside',
      type: 'inside',
      xAxisIndex: [0],
      filterMode: 'none',
      zoomOnMouseWheel: scrollZoom.value ? true : 'ctrl',
      moveOnMouseMove: false,
      moveOnMouseWheel: false,
      preventDefaultMouseMove: false,
    },
    {
      id: 'compare-slider',
      type: 'slider',
      xAxisIndex: [0],
      filterMode: 'none',
      left: 56,
      right: 20,
      bottom: 34,
      height: 24,
      borderColor: '#475569',
      backgroundColor: '#0f172a',
      fillerColor: 'rgba(96, 165, 250, 0.18)',
      textStyle: { color: '#cbd5e1' },
    },
  ],
  xAxis: {
    type: 'value',
    min: 0,
    name: 'Tid (s)',
    nameLocation: 'middle',
    nameGap: 28,
    axisLabel: { color: '#94a3b8' },
    splitLine: { lineStyle: { color: '#263449' } },
  },
  yAxis: {
    type: 'value',
    name: metric.value === 'speed' ? 'km/h' : 'G',
    min: metric.value === 'speed' ? interval.value.start : undefined,
    axisLabel: { color: '#94a3b8' },
    splitLine: { lineStyle: { color: '#334155' } },
  },
  series: selectedRuns.value.map(run => ({
    name: runLabel(run),
    type: 'line' as const,
    showSymbol: false,
    connectNulls: false,
    lineStyle: { width: 2 },
    data: run.points.map(point => [
      point.seconds,
      metric.value === 'speed' ? point.speed : point.g,
    ]),
  })),
}))
</script>

<template>
  <section class="comparison">
    <h2>Jämför acceleration</h2>

    <div class="controls">
      <label>
        Hastighetsintervall
        <select v-model="intervalId">
          <option v-for="i in intervals" :key="i.id" :value="i.id">
            {{ i.start }}–{{ i.end }} km/h
          </option>
        </select>
      </label>

      <label>
        Lägg till körning
        <select v-model="candidateTrip" :disabled="loading">
          <option :value="null" disabled>Välj körning</option>
          <option v-for="trip in availableTrips" :key="trip.id" :value="trip.id">
            #{{ trip.id }} · {{ new Date(trip.started_at.replace(' ', 'T') + (trip.started_at.includes('T') ? '' : 'Z')).toLocaleString('sv-SE') }}
          </option>
        </select>
      </label>

      <button
        type="button"
        :disabled="loading || candidateTrip === null || !availableTrips.some(t => t.id === candidateTrip)"
        @click="addTrip"
      >
        {{ loading ? 'Hämtar…' : 'Lägg till' }}
      </button>
    </div>

    <p v-if="error" class="error" role="alert">{{ error }}</p>

    <div v-for="trip in loadedTrips" :key="trip.id" class="loaded-trip">
      <label>
        Namn / bestyckning
        <input v-model="trip.label" type="text" :placeholder="'Körning #' + trip.id" />
      </label>
      <button type="button" class="secondary" @click="removeTrip(trip.id)">
        Ta bort #{{ trip.id }}
      </button>
      <p v-if="!runs.some(r => r.tripId === trip.id)" class="hint">
        Ingen komplett repa i valt intervall med tillräcklig GPS-kvalitet.
      </p>
    </div>

    <div v-if="runs.length" class="run-list">
      <div class="section-header">
        <h3>Accelerationsrepor</h3>
        <button type="button" class="secondary" @click="selectFastest">Välj snabbaste per körning</button>
      </div>
      <label v-for="run in runs" :key="run.id" class="run">
        <input
          type="checkbox"
          :checked="selectedIds.includes(run.id)"
          :disabled="!selectedIds.includes(run.id) && selectedIds.length >= MAX_SELECTED"
          @change="toggleRun(run.id)"
        />
        <span class="dot" :style="{ backgroundColor: colorFor(run.id) }"></span>
        <span>
          <strong>{{ runLabel(run) }}</strong>
          <small>{{ formatTime(run.startTime) }}</small>
        </span>
        <strong class="run-time">{{ run.duration.toFixed(2) }} s</strong>
      </label>
    </div>

    <div v-if="selectedRuns.length">
      <div class="section-header">
        <h3>{{ interval.start }}–{{ interval.end }} km/h</h3>
        <div class="metric-toggle">
          <button type="button" :class="{ active: metric === 'speed' }" :aria-pressed="metric === 'speed'" @click="metric = 'speed'">Hastighet</button>
          <button type="button" :class="{ active: metric === 'g' }" :aria-pressed="metric === 'g'" @click="metric = 'g'">G-kraft</button>
        </div>
      </div>

      <div class="zoom-controls">
        <button
          type="button"
          class="secondary"
          :aria-pressed="scrollZoom"
          @click="scrollZoom = !scrollZoom"
        >
          Scrollzoom: {{ scrollZoom ? 'på' : 'av' }}
        </button>
        <span>{{ scrollZoom ? 'Scrolla för att zooma.' : 'Ctrl + scroll för att zooma.' }} Dra i reglaget för att flytta intervallet.</span>
      </div>
      <VChart class="chart" :option="option" autoresize />

      <div class="results">
        <table>
          <thead>
            <tr>
              <th>Repa</th>
              <th>Tid</th>
              <th>Snitt-G</th>
              <th>Max-G</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="run in [...selectedRuns].sort((a, b) => a.duration - b.duration)" :key="run.id">
              <td><span class="dot" :style="{ backgroundColor: colorFor(run.id) }"></span> {{ runLabel(run) }}</td>
              <td>{{ run.duration.toFixed(2) }} s</td>
              <td>{{ run.averageG.toFixed(2) }}</td>
              <td>{{ run.maxG === null ? '–' : run.maxG.toFixed(2) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p class="hint">
        Tider interpoleras mellan GPS-punkter. För 0-start används sista punkten vid högst 1 km/h.
        Repor med dålig HDOP eller tidslucka över 1 sekund avbryts. Max-G är GPS-baserat och utjämnat.
      </p>
    </div>

    <p v-else class="hint">Lägg till en körning och välj minst en komplett accelerationsrepa.</p>
  </section>
</template>

<style scoped>
.comparison {
  background: #1e293b;
  min-width: 0;
  padding: 18px;
  border-radius: 12px;
}
h2, h3 { margin: 0; }
h2 { font-size: 22px; margin-bottom: 16px; }
h3 { font-size: 16px; }
.controls, .loaded-trip, .section-header {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: flex-end;
  margin-bottom: 16px;
}
.controls label, .loaded-trip label {
  display: flex;
  flex: 1 1 180px;
  min-width: 0;
  flex-direction: column;
  gap: 6px;
  color: #cbd5e1;
  font-size: 13px;
}
select, input[type="text"] {
  width: 100%;
  min-width: 0;
  min-height: 42px;
  border: 1px solid #475569;
  color: #f8fafc;
  background: #0f172a;
  border-radius: 8px;
  padding: 9px;
  font-size: 16px;
}
button {
  background: #2563eb;
  border: 0;
  border-radius: 8px;
  padding: 10px 12px;
  min-height: 42px;
  color: white;
  cursor: pointer;
}
button.secondary { background: #334155; border: 1px solid #475569; }
button:disabled { opacity: .5; cursor: not-allowed; }
.loaded-trip { background: #172338; padding: 12px; border-radius: 8px; }
.loaded-trip p { flex: 1 0 100%; margin: 0; }
.section-header { justify-content: space-between; align-items: center; margin-top: 20px; }
.metric-toggle { display: flex; gap: 4px; background: #0f172a; padding: 4px; border-radius: 8px; }
.metric-toggle button { background: transparent; }
.metric-toggle button.active { background: #2563eb; }
.run-list { margin-bottom: 20px; }
.run {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  background: #263449;
  border-radius: 6px;
  margin-bottom: 5px;
  cursor: pointer;
}
.run input { width: 18px; height: 18px; accent-color: #60a5fa; flex-shrink: 0; }
.run span { min-width: 0; overflow-wrap: anywhere; }
.run small { display: block; color: #94a3b8; font-size: 12px; }
.run-time { margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
.dot { display: inline-block; flex-shrink: 0; width: 10px; height: 10px; border-radius: 50%; }
.zoom-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 13px;
  color: #94a3b8;
}
.zoom-controls button[aria-pressed="true"] { background: #2563eb; }
.chart { width: 100%; height: 400px; min-width: 0; touch-action: pan-y; }
.chart :deep(canvas) { touch-action: pan-y; }
.results { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { padding: 10px 8px; border-bottom: 1px solid #334155; text-align: left; }
th { color: #94a3b8; }
th:not(:first-child), td:not(:first-child) { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.hint { color: #94a3b8; font-size: 13px; margin: 12px 0; }
.error { color: #f87171; }
@media (max-width: 560px) {
  .comparison { padding: 10px; }
  .controls { gap: 8px; }
  .controls label { flex-basis: 100%; }
  .controls button { width: 100%; }
  .chart { height: 360px; }
  .run { gap: 7px; padding: 8px; font-size: 13px; }
}
</style>
