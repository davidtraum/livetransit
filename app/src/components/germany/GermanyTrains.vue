<script setup lang="ts">
import { districtName } from '@shared/districts'
import type { LineDelay } from '@shared/stats'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { filter, lineOrder, lines, lineSort, period, useLoaded } from '@/composables/useGermanyStats'
import { useLateVehicles } from '@/composables/useLateVehicles'
import { ranked, SORTS } from '@/lib/germanyStats'
import { averageMinutes, percent } from '@/lib/usualDelay'
import Icon from '../Icon.vue'
import LineBadge from '../LineBadge.vue'
import RankRow from './RankRow.vue'
import SortBar from './SortBar.vue'
import StatsNote from './StatsNote.vue'

/** Trains and lines in order of their delays; for "now" the latest vehicles under way, a tap follows one live. */
const { t } = useI18n()
const router = useRouter()

useLoaded(lines)

const PAGE = 30
const shown = ref(PAGE)
const query = ref('')
watch([lineSort, lineOrder, period, filter, query], () => (shown.value = PAGE))

const plain = (text: string) => text.toLocaleLowerCase('de').replace(/\s+/g, '')
const places = (l: LineDelay) => l.places.map(districtName).filter(Boolean).join(', ')

const all = computed(() => (lines.data.value?.lines ? ranked(lines.data.value.lines, lineSort.value, lineOrder.value) : []))
/** With the places they have among all, also while searching. */
const rows = computed(() => {
  const wanted = plain(query.value)
  const found = all.value.map((line, i) => ({ line, rank: i + 1 }))
  return wanted ? found.filter(({ line }) => plain(line.line).includes(wanted) || plain(places(line)).includes(wanted)) : found
})
const vehicles = computed(() => {
  const wanted = plain(query.value)
  const found = lines.data.value?.vehicles ?? []
  return wanted ? found.filter((v) => [v.line, v.next, headsign(v.id) ?? ''].some((text) => plain(text).includes(wanted))) : found
})
const shownVehicles = computed(() => vehicles.value.slice(0, shown.value))
const { direction, headsign } = useLateVehicles(() => shownVehicles.value)
const nothing = computed(() => !(lines.data.value?.vehicles ? vehicles.value.length : rows.value.length))

const most = computed(() => Math.max(1, ...all.value.map((l) => (lineSort.value === 'max' ? l.max : l.avg))))
const lateText = (seconds: number) => (seconds < 30 ? t('time.minutes', { m: 0 }) : t('delay.late', { n: Math.round(seconds / 60) }))

function value(l: LineDelay) {
  if (lineSort.value === 'delay') return averageMinutes(l.avg)
  return lineSort.value === 'max' ? lateText(l.max) : percent(l.punctual)
}
const share = (l: LineDelay) => (lineSort.value === 'punctual' ? l.punctual : (lineSort.value === 'max' ? l.max : l.avg) / most.value)
function sub(l: LineDelay) {
  const parts = [
    lineSort.value === 'delay' ? null : t('stats.average', { value: averageMinutes(l.avg) }),
    lineSort.value === 'punctual' ? null : t('germany.punctual', { value: percent(l.punctual) }),
    lineSort.value === 'max' ? null : t('germany.atMost', { value: lateText(l.max) }),
  ]
  return parts.filter(Boolean).join(' · ')
}
</script>

<template>
  <div class="controls">
    <label class="search">
      <Icon name="search" />
      <input v-model="query" type="search" enterkeyhint="search" autocomplete="off" :placeholder="t('germany.search')" :aria-label="t('germany.search')" />
    </label>
    <SortBar v-if="period !== 'now'" v-model:by="lineSort" v-model:order="lineOrder" :sorts="SORTS" />
  </div>

  <h2 v-if="period === 'now'" class="section">{{ t('germany.latestNow') }}</h2>

  <StatsNote :source="lines" :empty="nothing">{{ query ? t('common.nothingFound') : t('germany.tooFew') }}</StatsNote>

  <ol v-if="!nothing" class="list" :class="{ stale: lines.stale.value }">
    <template v-if="lines.data.value?.vehicles">
      <RankRow
        v-for="v in shownVehicles"
        :key="v.id"
        :value="lateText(v.delay)"
        :sub="direction(v)"
        link
        @open="router.push({ name: 'trip', params: { id: v.id } })"
      >
        <LineBadge :mode="v.mode" :line="v.line" size="sm" />
      </RankRow>
    </template>
    <template v-else>
      <RankRow v-for="{ line: l, rank } in rows.slice(0, shown)" :key="`${l.mode}|${l.line}|${l.places[0]}`" :rank="rank" :value="value(l)" :share="share(l)" :sub="sub(l)">
        <LineBadge :mode="l.mode" :line="l.line" size="sm" />
        <span class="places">{{ places(l) }}</span>
      </RankRow>
    </template>
  </ol>
  <button v-if="(lines.data.value?.vehicles ?? rows).length > shown && !nothing" class="btn more" type="button" @click="shown += PAGE">
    {{ t('germany.more') }}
  </button>
</template>

<style scoped>
.controls {
  display: grid;
  gap: 8px;
  margin-bottom: 10px;
}

.search {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 46px;
  padding: 0 14px;
  border-radius: var(--radius);
  border: 1px solid var(--line);
  background: var(--surface);
}

.search:focus-within {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: -1px;
}

.search svg {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  color: var(--ink-mute);
}

.search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: none;
  /* below 16px iOS zooms in on focus */
  font-size: 16px;
  font-weight: 500;
}

.section {
  margin: 4px 4px 10px;
  font-size: 16px;
  font-weight: 700;
}

.places {
  font-size: 14px;
  font-weight: 500;
  line-height: 1.3;
  color: var(--ink-soft);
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
