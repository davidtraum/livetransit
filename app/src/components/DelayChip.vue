<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  /** seconds, null = no realtime data */
  delay: number | null
  cancelled?: boolean
  /** a delay from the past (ride history): no blinking live dot */
  still?: boolean
}>()

const { t } = useI18n()

const state = computed(() => {
  if (props.cancelled) return { cls: 'red', text: t('delay.cancelled') }
  if (props.delay === null) return { cls: 'grey', text: t('delay.scheduled') }
  const min = Math.round(props.delay / 60)
  if (min <= -1) return { cls: 'blue', text: t('delay.early', { n: -min }) }
  if (min === 0) return { cls: 'green', text: t('delay.onTime') }
  if (min < 5) return { cls: 'orange', text: t('delay.late', { n: min }) }
  return { cls: 'red', text: t('delay.late', { n: min }) }
})
</script>

<template>
  <span class="chip" :class="state.cls">
    <span v-if="delay !== null && !cancelled && !still" class="dot" />
    {{ state.text }}
  </span>
</template>

<style scoped>
.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
  animation: blink 1.6s ease-in-out infinite;
}

@keyframes blink {
  50% {
    opacity: 0.25;
  }
}

.green {
  background: var(--green-soft);
  color: var(--green-dark);
}
.orange {
  background: var(--orange-soft);
  color: var(--orange-dark);
}
.red {
  background: var(--red-soft);
  color: var(--red-dark);
}
.blue {
  background: var(--blue-soft);
  color: var(--blue-dark);
}
.grey {
  background: var(--surface-soft);
  color: var(--ink-soft);
}
</style>
