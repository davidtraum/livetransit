<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { mapInstance } from '@/composables/useMap'
import { currentDataZoom, loadError, serverBusy, visibleCount } from '@/composables/useVehicles'

const { t } = useI18n()

const state = computed(() => {
  if (!mapInstance.value) return { cls: 'loading', text: t('live.loadingMap') }
  if (currentDataZoom.value === null) return { cls: 'hint', text: t('live.tooFar') }
  if (serverBusy.value && visibleCount.value === 0) return { cls: 'error', text: t('live.busy') }
  if (loadError.value && visibleCount.value === 0) return { cls: 'error', text: t('live.offline') }
  // all good: no badge, the vehicles on the map speak for themselves
  return null
})

/**
 * Smaller vehicle classes only load when zoomed in (see shared/tiles.ts).
 * Offer a one-tap jump to the zoom level that shows the next classes.
 */
const more = computed(() => {
  if (!mapInstance.value) return null
  switch (currentDataZoom.value) {
    case null:
      return { label: t('live.moreTrains'), zoom: 5.8 }
    case 5:
      return { label: t('live.moreRegional'), zoom: 7.4 }
    case 7:
      return { label: t('live.moreLocal'), zoom: 10.4 }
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
    <div v-if="state" class="status" :class="state.cls" role="status">{{ state.text }}</div>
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
  padding: 7px 14px;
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

.status.error {
  color: var(--red-dark);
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
