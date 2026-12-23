<script setup lang="ts">
import { delaySlot, summarize, usualDelay } from '@shared/delays'
import type { DelayProfile, ModeGroup } from '@shared/types'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatNumber, intlLocale } from '@/i18n'
import { fetchDelays } from '@/lib/api'
import { formatDuration, formatTime } from '@/lib/clock'
import { averageMinutes, basisText, dayDelay, dayHours, hourRange, percent, weekdayName } from '@/lib/usualDelay'
import ActionSheet from './ActionSheet.vue'
import BarChart, { type Bar } from './BarChart.vue'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'

/** How late a line usually is: around the time of a ride, and hour by hour through each day of the week. */
const props = defineProps<{
  open: boolean
  mode: ModeGroup
  line: string
  /** where it was measured (`delayArea`): around a stop, or all along a run */
  areas: string[]
  /** epoch seconds the ride is due there */
  at: number
  /** the stop the areas are around; without it they are those of the whole run */
  stop?: string
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()

const profile = ref<DelayProfile | null>(null)
const failed = ref(false)
/** null = all days together */
const weekday = ref<number | null>(null)

let request: AbortController | null = null

async function load() {
  request?.abort()
  const mine = (request = new AbortController())
  profile.value = null
  failed.value = false
  try {
    const found = await fetchDelays(props.mode, props.line, props.areas, mine.signal)
    if (mine.signal.aborted) return
    // the day of the ride, if there is something to see on it
    const day = Math.floor(delaySlot(props.at) / 24)
    weekday.value = dayHours(found.slots, day).some((h) => h.delay) ? day : null
    profile.value = found
  } catch {
    if (!mine.signal.aborted) failed.value = true
  }
}

watch(
  () => props.open,
  (open) => (open ? void load() : request?.abort()),
  { immediate: true },
)

const usual = computed(() => (profile.value ? usualDelay(profile.value, props.at) : null))
const hours = computed(() => (profile.value ? dayHours(profile.value.slots, weekday.value) : []))

/** Hours that fit side by side under the chart; with more, every third one is named. */
const MAX_HOUR_LABELS = 12
const named = (hour: number) => hours.value.length <= MAX_HOUR_LABELS || hour % 3 === 0

const bars = computed<Bar[]>(() =>
  hours.value.map(({ hour, delay }) => ({
    key: String(hour),
    label: named(hour) ? String(hour) : '',
    title: hourRange(hour),
    value: delay && delay.avg / 60,
  })),
)
/** The hour of the ride is picked in the chart from the start. */
const rideBar = computed(() => {
  const i = hours.value.findIndex((h) => h.hour === delaySlot(props.at) % 24)
  return i < 0 ? null : i
})

const days = computed(() => [
  { key: null, label: t('usual.allDays'), title: t('usual.allDays') },
  ...Array.from({ length: 7 }, (_, d) => ({ key: d, label: weekdayName(d, 'short'), title: weekdayName(d, 'long') })),
])

const daySummary = computed(() => {
  const day = profile.value && dayDelay(profile.value.slots, weekday.value)
  return day ? t('stats.average', { value: averageMinutes(day.avg) }) : t('stats.noData')
})

const count = computed(() => (profile.value && summarize(profile.value.slots)?.count) ?? 0)
const fullDate = (at: number) =>
  new Date(at * 1000).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' })
const since = computed(() => (profile.value?.since ? fullDate(profile.value.since) : null))
const recordWhen = computed(() => {
  const record = profile.value?.record
  return record ? t('usual.recordWhen', { date: fullDate(record.at), time: formatTime(record.at), stop: record.stop }) : ''
})
</script>

<template>
  <ActionSheet :open="open" :title="t('usual.title')" @close="emit('close')">
    <div class="subject">
      <LineBadge :mode="mode" :line="line" size="sm" />
      <span>{{ stop ? t('usual.around', { stop }) : t('usual.wholeRun') }}</span>
    </div>

    <p v-if="failed" class="note error" role="alert">
      {{ t('usual.failed') }}
      <button type="button" class="link" @click="load">{{ t('profile.retry') }}</button>
    </p>
    <p v-else-if="!profile" class="note busy"><Icon name="spinner" /> {{ t('usual.loading') }}</p>
    <p v-else-if="!usual" class="note">{{ since ? t('usual.none', { date: since }) : t('usual.noneYet') }}</p>

    <template v-else>
      <div class="tiles">
        <div class="tile">
          <span class="tile-label">{{ t('stats.delay') }}</span>
          <span class="tile-value">{{ averageMinutes(usual.avg) }}</span>
        </div>
        <div class="tile">
          <span class="tile-label">{{ t('stats.punctual') }}</span>
          <span class="tile-value">{{ percent(usual.punctual) }}</span>
        </div>
        <span class="basis">{{ basisText(usual.basis, delaySlot(at)) }}</span>
      </div>

      <div class="days" role="radiogroup" :aria-label="t('stats.weekdays')">
        <button
          v-for="d in days"
          :key="String(d.key)"
          type="button"
          role="radio"
          :aria-checked="weekday === d.key"
          :aria-label="d.title"
          :class="{ on: weekday === d.key }"
          @click="weekday = d.key"
        >
          {{ d.label }}
        </button>
      </div>
      <BarChart
        :title="t('usual.byHour')"
        :bars="bars"
        :format="(v) => t('stats.average', { value: averageMinutes(v * 60) })"
        :axis="(v) => t('time.minutes', { m: formatNumber(v, Number.isInteger(v) ? 0 : 1) })"
        :summary="daySummary"
        :picked="rideBar"
      />
    </template>

    <div v-if="profile?.record" class="record">
      <span class="tile-label">{{ t('usual.record') }}</span>
      <span class="tile-value">{{ formatDuration(profile.record.delay) }}</span>
      <span class="basis">{{ recordWhen }}</span>
    </div>

    <p v-if="usual" class="source">{{ t('usual.source', { n: formatNumber(count), date: since ?? '' }, count) }}</p>
  </ActionSheet>
</template>

<style scoped>
.subject {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-soft);
}

.note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 4px 0 8px;
  font-size: 15px;
  font-weight: 500;
  line-height: 1.45;
  color: var(--ink-soft);
}

.note svg {
  width: 22px;
  height: 22px;
  color: var(--ink-mute);
}

.note.error {
  color: var(--red-dark);
}

.link {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font-weight: 700;
  text-decoration: underline;
}

.tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2px 10px;
  padding: 12px 14px;
  border-radius: var(--radius-lg);
  background: var(--surface-soft);
}

.record {
  display: flex;
  flex-direction: column;
  padding: 12px 14px;
  border-radius: var(--radius-lg);
  background: var(--surface-soft);
}

.tile {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.tile-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-soft);
}

.tile-value {
  font-size: 24px;
  font-weight: 700;
  line-height: 1.2;
}

.basis {
  grid-column: 1 / -1;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
}

.days {
  display: flex;
  padding: 3px;
  border-radius: 14px;
  background: var(--surface-soft);
  border: 1px solid var(--line);
}

.days button {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 36px;
  padding: 0 4px;
  border: 0;
  border-radius: 10px;
  background: none;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-soft);
}

.days button.on {
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 1px 3px rgba(16, 24, 32, 0.12);
}

.source {
  margin: 0;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ink-soft);
}
</style>
