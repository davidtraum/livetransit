<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { niceCeil } from '@/lib/rideStats'

export interface Bar {
  key: string
  /** under the bar: a letter or a short name */
  label: string
  /** in the readout and for screen readers: "Dezember 2026" */
  title: string
  /** null = nothing known (not the same as 0) */
  value: number | null
  /** a second line under the labels, shown where it changes: the year of a month */
  group?: string
}

/**
 * A small column chart in a card, one series: tapping, hovering or focusing a
 * column shows its value in the header, otherwise the header shows `summary`.
 */
const props = defineProps<{
  title: string
  bars: Bar[]
  /** value as text, e.g. "12 Fahrten" */
  format: (value: number) => string
  /** value as short axis text, e.g. "10 h" */
  axis: (value: number) => string
  summary: string
  /** counts: the axis only shows whole numbers */
  whole?: boolean
  /** index of a column that is picked from the start */
  picked?: number | null
}>()

const { t } = useI18n()

const max = computed(() => niceCeil(Math.max(0, ...props.bars.map((b) => b.value ?? 0)), props.whole))
/** The top and a line in between: half of it, but 10 rather than 12.5 below 25 (and so on). */
const ticks = computed(() => {
  const top = max.value
  const lead = top / 10 ** Math.floor(Math.log10(top))
  const mid = Math.abs(lead - 2.5) < 1e-9 ? top * 0.4 : top / 2
  return [top, mid].filter((v) => !props.whole || Number.isInteger(v))
})

const pinned = ref<number | null>(props.picked ?? null)
const hovered = ref<number | null>(null)
const shown = computed(() => hovered.value ?? pinned.value)
// other bars (another period): what was picked does not stay
watch(
  () => props.bars.map((b) => b.key).join(),
  () => {
    pinned.value = props.picked ?? null
    hovered.value = null
  },
)

/**
 * Where a group starts, and its name if it spans at least two bars (a single
 * column is too narrow, the name would run into the next one).
 */
const groups = computed(() => {
  const bars = props.bars
  if (!bars.some((b) => b.group)) return null
  return bars.map((b, i) => {
    const start = !!b.group && b.group !== bars[i - 1]?.group
    return { start, text: start && bars[i + 1]?.group === b.group ? b.group : '' }
  })
})

const valueText = (bar: Bar) => (bar.value === null ? t('stats.noData') : props.format(bar.value))
const readout = computed(() => {
  const bar = shown.value === null ? null : props.bars[shown.value]
  return bar ? t('stats.readout', { label: bar.title, value: valueText(bar) }) : props.summary
})

const height = (bar: Bar) => (bar.value ? `${Math.max(2, (100 * bar.value) / max.value)}%` : '0')

function toggle(i: number) {
  pinned.value = pinned.value === i ? null : i
}

function enter(e: PointerEvent, i: number) {
  if (e.pointerType === 'mouse') hovered.value = i
}
</script>

<template>
  <figure class="chart">
    <figcaption class="head">
      <h3>{{ title }}</h3>
      <span class="readout" aria-live="polite">{{ readout }}</span>
    </figcaption>
    <div class="plot" @pointerleave="hovered = null">
      <div class="grid" aria-hidden="true">
        <span v-for="tick in ticks" :key="tick" class="gridline" :style="{ bottom: `${(100 * tick) / max}%` }">
          <span class="tick">{{ axis(tick) }}</span>
        </span>
      </div>
      <div class="columns">
        <button
          v-for="(bar, i) in bars"
          :key="bar.key"
          class="column"
          :class="{ on: shown === i, off: shown !== null && shown !== i }"
          type="button"
          :aria-label="t('stats.readout', { label: bar.title, value: valueText(bar) })"
          :aria-pressed="pinned === i"
          @click="toggle(i)"
          @pointerenter="enter($event, i)"
          @focus="hovered = i"
          @blur="hovered = null"
        >
          <span v-if="bar.value === null" class="none" />
          <span v-else class="bar" :style="{ height: height(bar) }" />
        </button>
      </div>
    </div>
    <div class="labels" aria-hidden="true">
      <span v-for="(bar, i) in bars" :key="bar.key" class="label" :class="{ on: shown === i }">{{ bar.label }}</span>
    </div>
    <div v-if="groups" class="groups" aria-hidden="true">
      <span v-for="(group, i) in groups" :key="bars[i].key" class="group" :class="{ start: group.start }">{{ group.text }}</span>
    </div>
  </figure>
</template>

<style scoped>
.chart {
  margin: 0;
  padding: 14px 14px 10px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--line);
  background: var(--surface);
}

.head {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 12px;
}

h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-soft);
}

.readout {
  min-height: 1.3em;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
}

/* columns on the left, the axis ticks in a gutter on the right */
.plot {
  position: relative;
  height: 120px;
  margin-right: 44px;
  border-bottom: 1px solid var(--line-dark);
}

.grid {
  position: absolute;
  inset: 0 -44px 0 0;
  pointer-events: none;
}

.gridline {
  position: absolute;
  left: 0;
  right: 0;
  border-top: 1px solid var(--line);
}

.tick {
  position: absolute;
  right: 0;
  top: 0;
  transform: translateY(-50%);
  padding-left: 6px;
  background: var(--surface);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink-mute);
  white-space: nowrap;
}

.columns {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: stretch;
}

/* the whole column is the target, not only the bar */
.column {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0 1px;
  border: 0;
  background: none;
  cursor: pointer;
}

.column:focus-visible {
  outline: none;
  background: var(--blue-soft);
  border-radius: 6px 6px 0 0;
}

.bar {
  display: block;
  width: 70%;
  max-width: 24px;
  border-radius: 4px 4px 0 0;
  background: var(--blue-dark);
  transition:
    height 300ms ease,
    opacity 150ms ease;
}

.column.off .bar {
  opacity: 0.35;
}

/* nothing known for this column: a short mark on the baseline instead of a bar */
.none {
  width: 8px;
  height: 2px;
  margin-bottom: 3px;
  border-radius: 1px;
  background: var(--line-dark);
}

.labels {
  display: flex;
  margin: 5px 44px 0 0;
}

.label {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  /* many narrow columns with a label under every third: it may reach over its neighbours */
  justify-content: center;
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-mute);
  white-space: nowrap;
}

.label.on {
  color: var(--ink);
}

/* the year under its first month; it may reach over the next columns */
.groups {
  display: flex;
  margin: 2px 44px 0 0;
}

.group {
  flex: 1 1 0;
  min-width: 0;
  white-space: nowrap;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
  color: var(--ink-mute);
}

.group.start {
  padding-left: 3px;
  border-left: 1px solid var(--line-dark);
}
</style>
