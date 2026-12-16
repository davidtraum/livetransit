<script setup lang="ts">
import type { ModeGroup } from '@shared/types'
import { computed } from 'vue'
import { splitLineName } from '@shared/lineName'
import { MODE_STYLE } from '@/lib/theme'

const props = defineProps<{
  mode: ModeGroup
  line: string
  size?: 'sm' | 'md' | 'lg'
}>()

// mode colors everywhere, so a badge always matches the vehicle on the map
const colors = computed(() => {
  const s = MODE_STYLE[props.mode]
  return { bg: s.color, text: s.text }
})
const label = computed(() => splitLineName(props.line).line)
</script>

<template>
  <span
    class="badge"
    :class="size ?? 'md'"
    :style="{ background: colors.bg, color: colors.text }"
  >
    {{ label }}
  </span>
</template>

<style scoped>
.badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  min-width: 40px;
  padding: 3px 9px;
  border-radius: 6px;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
}

.sm {
  min-width: 34px;
  padding: 2px 7px;
  border-radius: 5px;
  font-size: 13px;
}

.lg {
  min-width: 58px;
  padding: 5px 12px;
  border-radius: 8px;
  font-size: 21px;
}
</style>
