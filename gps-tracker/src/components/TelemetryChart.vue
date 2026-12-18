<script setup lang="ts">
import { computed } from 'vue'
import { use } from 'echarts/core'
import type { EChartsOption } from 'echarts'
import { CanvasRenderer } from 'echarts/renderers'
import { LineChart } from 'echarts/charts'
import {
  GridComponent,
  TooltipComponent,
  DataZoomComponent,
  AxisPointerComponent,
} from 'echarts/components'
import VChart from 'vue-echarts'
import type { TelemetryPosition } from '../types/gps'

use([
  CanvasRenderer,
  LineChart,
  GridComponent,
  TooltipComponent,
  DataZoomComponent,
  AxisPointerComponent,
])

const props = defineProps<{
  positions: TelemetryPosition[]
}>()

const emit = defineEmits<{
  positionSelected: [position: TelemetryPosition | null]
}>()

const samples = computed(() => {
  const positions = props.positions.filter(
    p => p.recorded_at !== null && Number.isFinite(p.recorded_at),
  )
  const start = positions[0]?.recorded_at ?? 0

  return positions.map(position => ({
    time: (position.recorded_at! - start) / 1000,
    position,
  }))
})

const endTime = computed(() =>
  Math.max(1, samples.value.reduce((max, sample) => Math.max(max, sample.time), 0)),
)

const option = computed<EChartsOption>(() => ({
  animation: false,
  backgroundColor: 'transparent',

  textStyle: {
    color: '#94a3b8',
    fontSize: 11,
  },

  tooltip: {
    trigger: 'axis',
    triggerOn: 'mousemove|click|mousewheel',
    confine: true,
    axisPointer: { type: 'line' },
  },

  axisPointer: {
    link: [{ xAxisIndex: 'all' }],
  },

  grid: [
    { left: 52, right: 16, top: '6%', height: '23%' },
    { left: 52, right: 16, top: '35%', height: '23%' },
    { left: 52, right: 16, top: '64%', height: '23%' },
  ],

  xAxis: [0, 1, 2].map(index => ({
    type: 'value' as const,
    gridIndex: index,
    min: 0,
    max: endTime.value,
    axisLabel: {
      show: index === 2,
      formatter: '{value} s',
      hideOverlap: true,
      color: '#94a3b8',
    },
    splitLine: { show: false },
    axisLine: { lineStyle: { color: '#475569' } },
  })),

  yAxis: [
    { name: 'Hastighet (km/h)', gridIndex: 0, min: 0 },
    { name: 'Acceleration (G)', gridIndex: 1 },
    { name: 'Sidokraft (G)', gridIndex: 2 },
  ].map(axis => ({
    ...axis,
    type: 'value' as const,
    nameTextStyle: { color: '#cbd5e1', fontSize: 11 },
    axisLabel: { color: '#94a3b8', hideOverlap: true },
    splitLine: { lineStyle: { color: '#334155' } },
  })),

  // Endast reglaget: inget zoomande med scrollhjulet eller vertikala gester.
  dataZoom: [{
    type: 'slider',
    xAxisIndex: [0, 1, 2],
    filterMode: 'none',
    left: 52,
    right: 16,
    bottom: 8,
    height: 24,
    borderColor: '#475569',
    backgroundColor: '#0f172a',
    fillerColor: 'rgba(96, 165, 250, 0.18)',
    textStyle: { color: '#cbd5e1' },
  }],

  series: [
    {
      name: 'Hastighet',
      type: 'line',
      xAxisIndex: 0,
      yAxisIndex: 0,
      showSymbol: false,
      connectNulls: false,
      itemStyle: { color: '#60a5fa' },
      data: samples.value.map(s => [s.time, s.position.speed]),
    },
    {
      name: 'Acceleration / bromsning',
      type: 'line',
      xAxisIndex: 1,
      yAxisIndex: 1,
      showSymbol: false,
      connectNulls: false,
      itemStyle: { color: '#4ade80' },
      data: samples.value.map(s => [s.time, s.position.acceleration]),
    },
    {
      name: 'Sidokraft',
      type: 'line',
      xAxisIndex: 2,
      yAxisIndex: 2,
      showSymbol: false,
      connectNulls: false,
      itemStyle: { color: '#c084fc' },
      data: samples.value.map(s => [s.time, s.position.lateralAcceleration]),
    },
  ],
}))

function handleAxisPointer(event: unknown) {
  if (typeof event !== 'object' || event === null) return

  const info = event as {
    axesInfo?: { axisDim?: string; value?: unknown }[]
  }

  const axis = info.axesInfo?.find(a => a.axisDim === 'x')
  if (typeof axis?.value !== 'number' || !Number.isFinite(axis.value)) return

  const time = axis.value
  let nearest = samples.value[0]
  if (!nearest) return

  for (const sample of samples.value) {
    if (Math.abs(sample.time - time) < Math.abs(nearest.time - time)) {
      nearest = sample
    }
  }

  emit('positionSelected', nearest.position)
}
</script>

<template>
  <section class="telemetry-panel" aria-label="Telemetri">
    <div class="panel-header">
      <h2>Telemetri</h2>
    </div>

    <VChart
      v-if="samples.length"
      class="chart"
      :option="option"
      autoresize
      @updateAxisPointer="handleAxisPointer"
    />

    <p v-else class="empty">
      Ingen telemetridata tillgänglig.
    </p>
  </section>
</template>

<style scoped>
.telemetry-panel {
  min-width: 0;
  background: #1e293b;
  border-radius: 12px;
  padding: 14px;
  overflow: hidden;
}

.panel-header {
  display: flex;
  align-items: center;
  min-height: 36px;
  margin-bottom: 12px;
}

h2 {
  font-size: 20px;
  margin: 0;
}

.chart {
  width: 100%;
  min-width: 0;
  height: var(--panel-height, 600px);
  touch-action: pan-y;
}

.chart :deep(canvas) {
  touch-action: pan-y;
}

.empty {
  color: #94a3b8;
  margin: 0;
  padding: 12px 0;
}

@media (max-width: 560px) {
  .telemetry-panel {
    padding: 10px;
  }
}
</style>
