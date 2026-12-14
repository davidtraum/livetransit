<script setup lang="ts">
import { ALL_MODE_GROUPS } from '@shared/modes'
import type { ModeGroup } from '@shared/types'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { locate, locating, locationMessageKey, userPosition } from '@/composables/useGeolocation'
import { flyTo } from '@/composables/useMap'
import { toast } from '@/composables/useToast'
import { following } from '@/composables/useTrip'
import { hiddenModes } from '@/composables/useVehicles'
import { modeLabel } from '@/i18n'
import { MODE_STYLE } from '@/lib/theme'
import Icon from './Icon.vue'

/** `filter`: offer the filter of vehicle classes (not where the map shows only the journey's vehicles) */
const props = withDefaults(defineProps<{ filter?: boolean }>(), { filter: true })

const { t } = useI18n()
const filterOpen = ref(false)
watch(
  () => props.filter,
  (on) => !on && (filterOpen.value = false),
)
const layersBtn = ref<HTMLButtonElement>()
const filterPanel = ref<HTMLDivElement>()

// close the filter on any pointerdown outside the panel and its toggle button
// (capture phase, so the map can't swallow the event)
function onOutsidePointer(e: PointerEvent) {
  const t = e.target as Node | null
  if (t && (layersBtn.value?.contains(t) || filterPanel.value?.contains(t))) return
  filterOpen.value = false
}
watch(filterOpen, (open) => {
  if (open) document.addEventListener('pointerdown', onOutsidePointer, true)
  else document.removeEventListener('pointerdown', onOutsidePointer, true)
})
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutsidePointer, true))

// only shown while some modes are filtered out
const visibleCount = computed(() => ALL_MODE_GROUPS.filter((m) => !hiddenModes.has(m)).length)
const isFiltered = computed(() => visibleCount.value < ALL_MODE_GROUPS.length)

async function onLocate() {
  following.value = false
  try {
    const p = await locate()
    flyTo(p.lon, p.lat, 15)
  } catch (e) {
    toast(t(locationMessageKey(e)))
  }
}

function toggleMode(m: ModeGroup) {
  if (hiddenModes.has(m)) hiddenModes.delete(m)
  else hiddenModes.add(m)
}
</script>

<template>
  <div class="controls">
    <button
      v-if="filter"
      ref="layersBtn"
      class="icon-btn layers"
      :class="{ active: filterOpen }"
      type="button"
      :aria-label="
        isFiltered
          ? t('map.filterActive', { visible: visibleCount, total: ALL_MODE_GROUPS.length })
          : t('map.filter')
      "
      @click="filterOpen = !filterOpen"
    >
      <Icon name="layers" />
      <span v-if="isFiltered" class="badge" aria-hidden="true">{{ visibleCount }}</span>
    </button>
    <button
      class="icon-btn gps"
      :class="{ located: userPosition && !locating }"
      type="button"
      :aria-label="t('common.myLocation')"
      @click="onLocate"
    >
      <Icon :name="locating ? 'spinner' : 'locate'" />
    </button>

    <div v-if="filter && filterOpen" ref="filterPanel" class="filter">
      <p class="filter-title">{{ t('map.filterTitle') }}</p>
      <button
        v-for="m in ALL_MODE_GROUPS"
        :key="m"
        type="button"
        class="mode"
        :class="{ off: hiddenModes.has(m) }"
        :style="{ '--c': MODE_STYLE[m].color }"
        @click="toggleMode(m)"
      >
        <span class="swatch" />
        {{ modeLabel(m) }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.controls {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
}

.layers {
  position: relative;
}

.badge {
  position: absolute;
  top: -7px;
  right: -7px;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  border-radius: 11px;
  border: 2px solid var(--surface);
  background: var(--red);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  text-align: center;
  pointer-events: none;
}

.gps.located {
  color: var(--blue);
}

.filter {
  position: absolute;
  top: 0;
  right: calc(100% + 10px);
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 210px;
  padding: 12px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--line);
  background: var(--surface);
  box-shadow: var(--shadow-float);
  animation: pop-in 140ms ease-out;
}

.filter-title {
  margin: 2px 4px 6px;
  font-weight: 600;
}

.mode {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: var(--surface);
  font-weight: 500;
  text-align: left;
  transition: opacity 120ms ease;
}

.mode:active {
  filter: brightness(0.95);
}

.swatch {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  background: var(--c);
}

.mode.off {
  opacity: 0.45;
}

.mode.off .swatch {
  background: var(--line-dark);
}
</style>
