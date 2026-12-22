<script setup lang="ts">
import Icon from '../Icon.vue'

/** One row of a ranking: place, name (slot), what is behind the number, and the number with a bar. */
defineProps<{
  rank?: number
  sub?: string
  value: string
  /** how much of the bar is filled, 0–1; none without */
  share?: number
  /** tapping it leads somewhere */
  link?: boolean
}>()
const emit = defineEmits<{ open: [] }>()
</script>

<template>
  <li class="item">
    <component :is="link ? 'button' : 'div'" class="row" :type="link ? 'button' : undefined" @click="link && emit('open')">
      <span v-if="rank" class="rank">{{ rank }}</span>
      <span class="body">
        <span class="top">
          <span class="name"><slot /></span>
          <span class="value">{{ value }}</span>
        </span>
        <span v-if="share !== undefined" class="track"><span class="bar" :style="{ width: `${100 * share}%` }" /></span>
        <span v-if="sub" class="sub">{{ sub }}</span>
      </span>
      <Icon v-if="link" name="chevron" class="chevron" />
    </component>
  </li>
</template>

<style scoped>
.item + .item {
  border-top: 1px solid var(--line);
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 52px;
  padding: 10px 14px;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
}

.row:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: -3px;
}

.rank {
  flex-shrink: 0;
  min-width: 22px;
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--ink-mute);
}

.body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.name {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  font-size: 15px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.value {
  flex-shrink: 0;
  font-size: 15px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.track {
  display: block;
  height: 6px;
}

.bar {
  display: block;
  height: 100%;
  min-width: 2px;
  border-radius: 0 3px 3px 0;
  background: var(--blue-dark);
}

.sub {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--ink-soft);
}

.chevron {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  color: var(--ink-mute);
}
</style>
