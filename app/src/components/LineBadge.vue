<script setup lang="ts">
import type { ModeGroup } from '@shared/types'
import { computed } from 'vue'
import { MODE_STYLE, splitLineName } from '@/lib/theme'

const props = defineProps<{
  mode: ModeGroup
  line: string
  size?: 'sm' | 'md' | 'lg'
}>()

// mode colors everywhere, so a badge always matches the vehicle on the map
const colors = computed(() => {
  const s = MODE_STYLE[props.mode]
  return { bg: s.color, edge: s.dark, text: s.text }
})
const label = computed(() => splitLineName(props.line).line)
</script>

<template>
  <span
    class="badge"
    :class="size ?? 'md'"
    :style="{ background: colors.bg, color: colors.text, borderBottomColor: colors.edge }"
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
  padding: 3px 10px 2px;
  border-radius: 11px;
  border-bottom: 3px solid;
  font-size: 15px;
  font-weight: 900;
  line-height: 1.2;
  white-space: nowrap;
}

.sm {
  min-width: 34px;
  padding: 2px 7px 1px;
  border-radius: 8px;
  border-bottom-width: 3px;
  font-size: 13px;
}

.lg {
  min-width: 58px;
  padding: 6px 13px 4px;
  border-radius: 15px;
  border-bottom-width: 4px;
  font-size: 21px;
}
</style>
