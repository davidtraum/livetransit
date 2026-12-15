<script setup lang="ts">
import { distance } from '@shared/geo'
import { isRailStop } from '@shared/modes'
import type { ModeGroup } from '@shared/types'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { userPosition } from '@/composables/useGeolocation'
import { stopInfo } from '@/composables/useStation'
import { stationMarker, stationModes as modes, stationName as name } from '@/composables/useStationView'
import { formatDistance, modeLabel } from '@/i18n'
import { MODE_STYLE } from '@/lib/theme'
import Icon from './Icon.vue'

/** Icon, name, vehicle classes and distance of the station shown. */
defineProps<{ closable: boolean }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()

const topMode = computed<ModeGroup>(() => modes.value[0] ?? 'bus')
const kindLabel = computed(() => {
  if (!modes.value.length) return t('stop.label')
  return isRailStop(modes.value) ? t('stop.station') : t('stop.label')
})

const distanceLabel = computed(() => {
  const p = userPosition.value
  const s = stationMarker.value ?? stopInfo.value
  if (!p || !s) return null
  const m = distance([p.lon, p.lat], [s.lon, s.lat])
  return t('common.away', { distance: formatDistance(m) })
})
</script>

<template>
  <header>
    <span
      class="stop-icon"
      :style="{ background: MODE_STYLE[topMode].color }"
      aria-hidden="true"
    >
      <Icon name="stop" />
    </span>
    <div class="title">
      <h2 class="name">{{ name }}</h2>
      <div class="sub">
        <span
          v-for="m in modes"
          :key="m"
          class="mode-dot"
          :style="{ background: MODE_STYLE[m].color }"
          :title="modeLabel(m)"
        />
        <span class="sub-text">
          {{ kindLabel }}<template v-if="distanceLabel"> · {{ distanceLabel }}</template>
        </span>
      </div>
    </div>
    <button v-if="closable" class="icon-btn close" type="button" :aria-label="t('common.close')" @pointerdown.stop @click="emit('close')">
      <Icon name="close" />
    </button>
  </header>
</template>

<style scoped>
header {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 6px 0 12px;
}

.stop-icon {
  display: grid;
  place-items: center;
  width: 50px;
  height: 50px;
  flex-shrink: 0;
  border-radius: 12px;
  color: #fff;
}

.stop-icon svg {
  width: 26px;
  height: 26px;
}

.title {
  flex: 1;
  min-width: 0;
}

.name {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  margin: 0;
  font-size: 19px;
  font-weight: 700;
  line-height: 1.2;
}

.sub {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 3px;
  min-width: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-soft);
}

.sub-text {
  margin-left: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mode-dot {
  width: 10px;
  height: 10px;
  flex-shrink: 0;
  border-radius: 50%;
}

.close {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
}

.close svg {
  width: 20px;
  height: 20px;
}
</style>
