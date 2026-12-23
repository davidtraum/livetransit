<script setup lang="ts">
import { FULL_FIELDS, hasLineRanking, pick, STAT_GROUPS, weekdayOf } from '@shared/stats'
import type { ModeGroup } from '@shared/types'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { filter, germany, latest, period, section, showPlace, useLoaded } from '@/composables/useGermanyStats'
import { useLateVehicles } from '@/composables/useLateVehicles'
import { formatNumber, intlLocale } from '@/i18n'
import { byDay, byHour, byWeekday, lateness, numbers, ranked, regions, type DelayNumbers } from '@/lib/germanyStats'
import { MODE_STYLE } from '@/lib/theme'
import { averageMinutes, hourRange, percent, weekdayName } from '@/lib/usualDelay'
import BarChart, { type Bar } from '../BarChart.vue'
import LineBadge from '../LineBadge.vue'
import LatenessBar from './LatenessBar.vue'
import RankRow from './RankRow.vue'
import StatsNote from './StatsNote.vue'

/** The delays at a glance: the numbers, who is latest right now, the day, the vehicle classes and the best and worst state. */
const { t } = useI18n()
const router = useRouter()

useLoaded(germany, latest)

const stats = germany.data
const live = computed(() => stats.value?.period === 'now')
const totals = computed(() => (stats.value ? pick(stats.value.totals, filter.value, FULL_FIELDS) : null))
const all = computed(() => totals.value && numbers(totals.value))
const parts = computed(() => (totals.value ? lateness(totals.value) : []))
/** more than an hour late, of a thousand */
const hourLate = computed(() => (all.value ? parts.value[4] / all.value.count : 0))

const LATEST = 5
const vehicles = computed(() => (latest.stale.value ? [] : (latest.data.value?.vehicles ?? []).slice(0, LATEST)))
const { direction } = useLateVehicles(() => vehicles.value)
const lateText = (seconds: number) => t('delay.late', { n: Math.round(seconds / 60) })

/* ---- charts ---- */

const minutes = (d: DelayNumbers | null) => d && d.avg / 60
const format = (v: number) => averageMinutes(v * 60)
const axis = (v: number) => t('time.minutes', { m: formatNumber(v, Number.isInteger(v) ? 0 : 1) })
const average = computed(() => (all.value ? t('stats.average', { value: averageMinutes(all.value.avg) }) : t('stats.noData')))

const hourBars = computed<Bar[]>(() =>
  stats.value
    ? byHour(stats.value, filter.value).map((d, hour) => ({ key: String(hour), label: hour % 3 ? '' : String(hour), title: hourRange(hour), value: minutes(d) }))
    : [],
)
const dayBars = computed<Bar[]>(() => {
  const days = stats.value ? byDay(stats.value, filter.value) : []
  return days.map(({ day, delay }, i) => {
    const date = new Date(`${day}T12:00:00`)
    const label = days.length <= 7 ? weekdayName(weekdayOf(day), 'short') : i % 5 === 0 ? date.toLocaleDateString(intlLocale(), { day: 'numeric', month: 'numeric' }) : ''
    return { key: day, label, title: date.toLocaleDateString(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' }), value: minutes(delay) }
  })
})
const weekdayBars = computed<Bar[]>(() =>
  stats.value && stats.value.days.length > 7
    ? byWeekday(stats.value, filter.value).map((d, i) => ({ key: String(i), label: weekdayName(i, 'short'), title: weekdayName(i, 'long'), value: minutes(d) }))
    : [],
)

/* ---- vehicle classes, whatever is picked ---- */

const GROUP_MODE: Record<(typeof STAT_GROUPS)[number], ModeGroup> = {
  longdistance: 'longdistance',
  regional: 'regional',
  suburban: 'suburban',
  city: 'subway',
  bus: 'bus',
  coach: 'coach',
}
const groups = computed(() => {
  const found = STAT_GROUPS.flatMap((group) => {
    const n = stats.value && numbers(pick(stats.value.totals, group, FULL_FIELDS))
    return n ? [{ group, ...n }] : []
  })
  const max = Math.max(1, ...found.map((g) => g.avg))
  return found.map((g) => ({ ...g, width: `${(100 * g.avg) / max}%`, color: MODE_STYLE[GROUP_MODE[g.group]].dark }))
})

/* ---- states ---- */

const states = computed(() => {
  const list = stats.value ? ranked(regions(stats.value, 'states', filter.value), 'delay', 'late') : []
  return list.length < 2 ? [] : [{ id: 'worst', ...list[0] }, { id: 'best', ...list[list.length - 1] }]
})

const since = computed(() =>
  stats.value?.since ? new Date(stats.value.since * 1000).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '',
)
</script>

<template>
  <StatsNote :source="germany" :empty="!all">{{ stats?.at ? t('germany.nothing') : t('germany.none') }}</StatsNote>

  <div v-if="all" class="content" :class="{ stale: germany.stale.value }">
    <div class="tiles">
      <div class="tile">
        <span class="tile-label">{{ t('stats.delay') }}</span>
        <span class="tile-value">{{ averageMinutes(all.avg) }}</span>
      </div>
      <div class="tile">
        <span class="tile-label">{{ t('stats.punctual') }}</span>
        <span class="tile-value">{{ percent(all.punctual) }}</span>
      </div>
      <div class="tile">
        <span class="tile-label">{{ t('germany.hourLate') }}</span>
        <span class="tile-value">{{ live ? formatNumber(parts[4]) : hourLate.toLocaleString(intlLocale(), { style: 'percent', maximumFractionDigits: 1 }) }}</span>
      </div>
      <div class="tile">
        <span class="tile-label">{{ live ? t('germany.vehicles') : t('germany.measurements') }}</span>
        <span class="tile-value">{{ formatNumber(all.count) }}</span>
      </div>
    </div>

    <LatenessBar :parts="parts" />

    <template v-if="vehicles.length">
      <h2 class="section">{{ t('germany.latestNow') }}</h2>
      <ul class="card list">
        <RankRow
          v-for="v in vehicles"
          :key="v.id"
          :value="lateText(v.delay)"
          :sub="direction(v)"
          link
          @open="router.push({ name: 'trip', params: { id: v.id } })"
        >
          <LineBadge :mode="v.mode" :line="v.line" size="sm" />
        </RankRow>
      </ul>
      <button v-if="hasLineRanking(filter)" class="btn more" type="button" @click="section = 'trains'">{{ t('germany.allLines') }}</button>
    </template>

    <template v-if="states.length">
      <h2 class="section">{{ t('germany.states') }}</h2>
      <ul class="card list">
        <RankRow v-for="s in states" :key="s.id" :value="averageMinutes(s.avg)" :sub="t(`germany.extreme.${s.id}`)" link @open="showPlace(s.key)">
          {{ t(`states.${s.key}`) }}
        </RankRow>
      </ul>
      <button class="btn more" type="button" @click="section = 'regions'">{{ t('germany.allRegions') }}</button>
    </template>

    <template v-if="!live">
      <h2 class="section">{{ t('germany.when') }}</h2>
      <div class="charts">
        <BarChart :title="t('germany.byHour')" :bars="hourBars" :format="format" :axis="axis" :summary="average" />
        <BarChart v-if="dayBars.length > 1" :title="t('germany.byDay')" :bars="dayBars" :format="format" :axis="axis" :summary="average" />
        <BarChart v-if="weekdayBars.length" :title="t('germany.byWeekday')" :bars="weekdayBars" :format="format" :axis="axis" :summary="average" />
      </div>
    </template>

    <h2 class="section">{{ t('germany.byMode') }}</h2>
    <ul class="card list">
      <li v-for="g in groups" :key="g.group" class="group">
        <span class="group-head">
          <span class="group-name">{{ t(`germany.filters.${g.group}`) }}</span>
          <span class="group-value">{{ averageMinutes(g.avg) }}</span>
        </span>
        <span class="group-track"><span class="group-bar" :style="{ width: g.width, background: g.color }" /></span>
        <span class="group-sub">{{ t('germany.punctual', { value: percent(g.punctual) }) }}</span>
      </li>
    </ul>

    <p class="source">{{ t('germany.source', { date: since }) }}</p>
  </div>
</template>

<style scoped>
.content {
  display: grid;
  gap: 10px;
  transition: opacity 150ms ease;
}

.stale {
  opacity: 0.5;
}

.tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.tile {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 12px 14px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--line);
  background: var(--surface);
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

.section {
  margin: 14px 4px 0;
  font-size: 16px;
  font-weight: 700;
}

.card {
  margin: 0;
  border-radius: var(--radius-lg);
  border: 1px solid var(--line);
  background: var(--surface);
}

.list {
  padding: 0;
  list-style: none;
  overflow: hidden;
}

.more {
  width: 100%;
}

.charts {
  display: grid;
  gap: 10px;
}

.group {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 11px 14px;
}

.group + .group {
  border-top: 1px solid var(--line);
}

.group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  font-size: 15px;
}

.group-name {
  font-weight: 600;
}

.group-value {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.group-track {
  display: block;
  height: 8px;
}

.group-bar {
  display: block;
  height: 100%;
  min-width: 2px;
  border-radius: 0 4px 4px 0;
}

.group-sub {
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
}

.source {
  margin: 8px 4px 0;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.45;
  color: var(--ink-soft);
}

@media (min-width: 560px) {
  .tiles {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  .charts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
