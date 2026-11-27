
<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

interface Position {
  latitude: number
  longitude: number
}

const props = defineProps<{
  positions: Position[]
}>()

let map: L.Map | undefined
let route: L.Polyline | undefined

function updateRoute() {
  if (!map) return

  if (route) {
    map.removeLayer(route)
    route = undefined
  }

  const coordinates = props.positions
    .filter(p =>
      Number.isFinite(p.latitude) &&
      Number.isFinite(p.longitude)
    )
    .map(p => [p.latitude, p.longitude] as L.LatLngTuple)

  if (coordinates.length === 0) return

  route = L.polyline(coordinates, {
    color: '#3b82f6',
    weight: 4,
  }).addTo(map)

  if (coordinates.length === 1) {
    map.setView(coordinates[0]!, 16)
  } else {
    map.fitBounds(route.getBounds(), {
      padding: [30, 30],
    })
  }
}

onMounted(() => {
  map = L.map('trip-map').setView([62.6, 17.0], 10)

  L.tileLayer(
    'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    },
  ).addTo(map)

  updateRoute()
})

watch(() => props.positions, updateRoute)

onUnmounted(() => {
  map?.remove()
})
</script>

<template>
  <div id="trip-map"></div>
</template>

<style scoped>
#trip-map {
  height: 65vh;
  min-height: 500px;
  width: 100%;
  border-radius: 12px;
}
</style>
