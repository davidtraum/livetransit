<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  /** seconds, null = no realtime data */
  delay: number | null
  cancelled?: boolean
}>()

const state = computed(() => {
  if (props.cancelled) return { cls: 'red', text: 'Fällt aus' }
  if (props.delay === null) return { cls: 'grey', text: 'Fahrplan' }
  const min = Math.round(props.delay / 60)
  if (min <= -1) return { cls: 'blue', text: `${-min} min früher` }
  if (min === 0) return { cls: 'green', text: 'Pünktlich' }
  if (min < 5) return { cls: 'orange', text: `+${min} min` }
  return { cls: 'red', text: `+${min} min` }
})
</script>

<template>
  <span class="chip" :class="state.cls">
    <span v-if="delay !== null && !cancelled" class="dot" />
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
  font-weight: 800;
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
