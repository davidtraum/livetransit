<script setup lang="ts">
import { computed } from 'vue'
import { mapInstance } from '@/composables/useMap'
import { currentDataZoom, loadError, loadingCount, serverBusy, visibleCount } from '@/composables/useVehicles'

const state = computed(() => {
  if (!mapInstance.value) return { cls: 'loading', text: 'Lade Karte …' }
  if (currentDataZoom.value === null) return { cls: 'hint', text: 'Zu weit weg für Fahrzeuge' }
  if (serverBusy.value && visibleCount.value === 0) return { cls: 'error', text: 'Datenquelle ausgelastet, gleich geht’s weiter' }
  if (loadError.value && visibleCount.value === 0) return { cls: 'error', text: 'Keine Verbindung zum Server' }
  if (loadingCount.value > 0 && visibleCount.value === 0) return { cls: 'loading', text: 'Lade Fahrzeuge …' }
  const n = visibleCount.value
  return { cls: 'live', text: `${n.toLocaleString('de-DE')} ${n === 1 ? 'Fahrzeug' : 'Fahrzeuge'}` }
})

/**
 * Smaller vehicle classes only load when zoomed in (see shared/tiles.ts).
 * Offer a one-tap jump to the zoom level that shows the next classes.
 */
const more = computed(() => {
  if (!mapInstance.value) return null
  switch (currentDataZoom.value) {
    case null:
      return { label: 'Züge', zoom: 5.8 }
    case 5:
      return { label: 'Regio & S-Bahn', zoom: 7.4 }
    case 7:
      return { label: 'Bus & Tram', zoom: 10.4 }
    default:
      return null
  }
})

function zoomToMore() {
  const map = mapInstance.value
  if (map && more.value) map.easeTo({ zoom: more.value.zoom, duration: 700 })
}
</script>

<template>
  <div class="wrap">
    <div class="status" :class="state.cls" role="status">
      <span v-if="state.cls === 'live'" class="live-tag"><span class="dot" />LIVE</span>
      {{ state.text }}
    </div>
    <button v-if="more" class="more" type="button" @click="zoomToMore">+ {{ more.label }}</button>
  </div>
</template>

<style scoped>
.wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 14px 7px 8px;
  border-radius: 999px;
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-float);
  font-size: 14px;
  font-weight: 800;
  color: var(--ink-soft);
  white-space: nowrap;
}

.status.hint,
.status.loading,
.status.error {
  padding-left: 14px;
}

.status.error {
  color: var(--red-dark);
}

.live-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--red);
  color: #fff;
  font-size: 11px;
  letter-spacing: 0.08em;
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #fff;
  animation: blink 1.4s ease-in-out infinite;
}

@keyframes blink {
  50% {
    opacity: 0.3;
  }
}

/* the status container ignores pointer events so the map stays draggable around it */
.more {
  pointer-events: auto;
  padding: 7px 14px;
  border-radius: 999px;
  border: 2px solid var(--blue-dark);
  border-bottom-width: 4px;
  background: var(--blue);
  color: #fff;
  box-shadow: var(--shadow-float);
  font-size: 14px;
  font-weight: 800;
  white-space: nowrap;
  transition:
    transform 80ms ease,
    border-bottom-width 80ms ease;
}

.more:active {
  transform: translateY(2px);
  border-bottom-width: 2px;
}
</style>
