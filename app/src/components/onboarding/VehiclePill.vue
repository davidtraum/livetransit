<script setup lang="ts">
import type { ModeGroup } from '@shared/types'
import { computed } from 'vue'
import { MODE_STYLE } from '@/lib/theme'

/** A vehicle badge as the map draws it (see lib/pills.ts), as SVG centered on 0,0. */
const props = defineProps<{ mode: ModeGroup; line: string }>()

const style = computed(() => MODE_STYLE[props.mode])
const width = computed(() => Math.max(26, props.line.length * 7.4 + 12))
</script>

<template>
  <g class="vehicle-pill">
    <rect :x="-width / 2 - 2" y="-12" :width="width + 4" height="27" rx="9" style="fill: var(--map-casing)" />
    <rect :x="-width / 2" y="-7" :width="width" height="20" rx="7" :fill="style.dark" />
    <rect :x="-width / 2" y="-10" :width="width" height="20" rx="7" :fill="style.color" />
    <text y="0.5" dy="0.35em" text-anchor="middle" :fill="style.text">{{ line }}</text>
  </g>
</template>

<style scoped>
.vehicle-pill {
  filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.18));
}

text {
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 700;
}
</style>
