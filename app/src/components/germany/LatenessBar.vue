<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { theme } from '@/composables/useTheme'
import { HEAT_COLORS, inkOn } from '@/lib/heatmap'
import { percent } from '@/lib/usualDelay'

/** All measurements in one bar, split by how late they were: on time in green, later in ever stronger orange. */
const props = defineProps<{ parts: readonly number[] }>()
const { t } = useI18n()

const PARTS = ['onTime', 'from6', 'from15', 'from30', 'from60'] as const
const GREEN = '#2f9e44'

const total = computed(() => props.parts.reduce((a, b) => a + b, 0))
const segments = computed(() =>
  PARTS.map((key, i) => {
    const color = i === 0 ? GREEN : HEAT_COLORS[theme.value][i + (theme.value === 'dark' ? 1 : 0)]
    const share = total.value ? props.parts[i] / total.value : 0
    return { key, share, color, ink: inkOn(color), name: t(`germany.late.${key}`), text: shareText(share) }
  }),
)

/** Small shares are not "0 %". */
function shareText(share: number): string {
  if (share > 0 && share < 0.005) return t('germany.lessThan', { value: percent(0.01) })
  // 99.6 % is not all of them either
  return share > 0.995 && share < 1 ? percent(0.99) : percent(share)
}

const picked = ref<string | null>(null)
</script>

<template>
  <figure class="card">
    <figcaption>{{ t('germany.lateness') }}</figcaption>
    <div class="stack" aria-hidden="true">
      <span
        v-for="s in segments.filter((x) => x.share > 0)"
        :key="s.key"
        class="part"
        :class="{ off: picked && picked !== s.key }"
        :style="{ flexGrow: s.share, background: s.color, color: s.ink }"
        @pointerenter="picked = s.key"
        @pointerleave="picked = null"
      >
        <template v-if="s.share >= 0.13">{{ s.text }}</template>
      </span>
    </div>
    <ul class="legend">
      <li v-for="s in segments" :key="s.key" :class="{ off: picked && picked !== s.key }">
        <span class="swatch" :style="{ background: s.color }" />
        <span class="legend-name">{{ s.name }}</span>
        <span class="legend-value">{{ s.text }}</span>
      </li>
    </ul>
  </figure>
</template>

<style scoped>
.card {
  margin: 0;
  padding: 14px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--line);
  background: var(--surface);
}

figcaption {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-soft);
}

.stack {
  display: flex;
  gap: 2px;
  height: 28px;
  margin: 10px 0 12px;
}

.part {
  flex: 0 1 0;
  min-width: 3px;
  display: flex;
  align-items: center;
  padding: 0 8px;
  border-radius: 4px;
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  transition: opacity 150ms ease;
}

/* too narrow for its share, which the legend has: no padding that would widen it */
.part:empty {
  padding: 0;
}

.legend {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 14px;
}

.legend li {
  display: flex;
  align-items: center;
  gap: 9px;
  transition: opacity 150ms ease;
}

.swatch {
  flex-shrink: 0;
  width: 12px;
  height: 12px;
  border-radius: 3px;
}

.legend-name {
  flex: 1;
  font-weight: 500;
  color: var(--ink-soft);
}

.legend-value {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.off {
  opacity: 0.35;
}
</style>
