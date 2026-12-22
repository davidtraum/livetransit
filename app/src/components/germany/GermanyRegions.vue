<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { filter, germany, level, period, regionOrder, regionSort, showPlace, useLoaded } from '@/composables/useGermanyStats'
import { formatNumber } from '@/i18n'
import { ranked, REGION_LEVELS, regions, type Region, type SortBy } from '@/lib/germanyStats'
import { averageMinutes, percent } from '@/lib/usualDelay'
import RankRow from './RankRow.vue'
import SortBar from './SortBar.vue'
import StatsNote from './StatsNote.vue'

/** The states, cities and rural districts in order of their delays; a tap shows one on the map. */
const { t } = useI18n()

useLoaded(germany)

const SORTS: readonly SortBy[] = ['delay', 'punctual']
const PAGE = 30
const shown = ref(PAGE)
watch([level, regionSort, regionOrder, period, filter], () => (shown.value = PAGE))

const rows = computed(() => (germany.data.value ? ranked(regions(germany.data.value, level.value, filter.value), regionSort.value, regionOrder.value) : []))
const most = computed(() => Math.max(1, ...rows.value.map((r) => r.avg)))

const byDelay = computed(() => regionSort.value === 'delay')
const name = (r: Region) => r.name ?? t(`states.${r.key}`)
function sub(r: Region) {
  const live = germany.data.value?.period === 'now'
  const n = t(live ? 'germany.nVehicles' : 'germany.nMeasurements', { n: formatNumber(r.count) }, r.count)
  const other = byDelay.value ? t('germany.punctual', { value: percent(r.punctual) }) : t('stats.average', { value: averageMinutes(r.avg) })
  return [r.name === null ? null : t(`states.${r.state}`), other, n].filter(Boolean).join(' · ')
}
</script>

<template>
  <div class="controls">
    <div class="levels" role="radiogroup" :aria-label="t('germany.levels.label')">
      <button v-for="l in REGION_LEVELS" :key="l" class="level" :class="{ on: level === l }" type="button" role="radio" :aria-checked="level === l" @click="level = l">
        {{ t(`germany.levels.${l}`) }}
      </button>
    </div>
    <SortBar v-model:by="regionSort" v-model:order="regionOrder" :sorts="SORTS" />
  </div>

  <StatsNote :source="germany" :empty="!rows.length">{{ t('germany.tooFew') }}</StatsNote>

  <ol v-if="rows.length" class="list" :class="{ stale: germany.stale.value }">
    <RankRow
      v-for="(r, i) in rows.slice(0, shown)"
      :key="r.key"
      :rank="i + 1"
      :value="byDelay ? averageMinutes(r.avg) : percent(r.punctual)"
      :share="byDelay ? r.avg / most : r.punctual"
      :sub="sub(r)"
      link
      @open="showPlace(r.key)"
    >
      {{ name(r) }}
    </RankRow>
  </ol>
  <button v-if="rows.length > shown" class="btn more" type="button" @click="shown += PAGE">{{ t('germany.more') }}</button>
</template>

<style scoped>
.controls {
  display: grid;
  gap: 8px;
  margin-bottom: 10px;
}

.levels {
  display: flex;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  overflow: hidden;
}

.level {
  flex: 1 1 auto;
  min-height: 42px;
  padding: 0 8px;
  border: 0;
  background: none;
  color: var(--ink-soft);
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
}

.level + .level {
  border-left: 1px solid var(--line);
}

.level.on {
  background: var(--ink);
  color: var(--on-ink);
}

.level:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: -2px;
}

.list {
  margin: 0;
  padding: 0;
  list-style: none;
  border-radius: var(--radius-lg);
  border: 1px solid var(--line);
  background: var(--surface);
  overflow: hidden;
  transition: opacity 150ms ease;
}

.stale {
  opacity: 0.5;
}

.more {
  width: 100%;
  margin-top: 10px;
}
</style>
