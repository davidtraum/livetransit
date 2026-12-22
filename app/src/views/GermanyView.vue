<script setup lang="ts">
import { hasLineRanking, STAT_FILTERS, STAT_PERIODS } from '@shared/stats'
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import GermanyMap from '@/components/germany/GermanyMap.vue'
import GermanyOverview from '@/components/germany/GermanyOverview.vue'
import GermanyRegions from '@/components/germany/GermanyRegions.vue'
import GermanyTrains from '@/components/germany/GermanyTrains.vue'
import { filter, germany, period, section, SECTIONS, useLoaded, type Section } from '@/composables/useGermanyStats'
import { formatTime } from '@/lib/clock'

/** The delays in all of Germany: at a glance, on a map, and as rankings of the regions and the trains. */
const { t } = useI18n()

useLoaded(germany)

const PAGES = { overview: GermanyOverview, map: GermanyMap, regions: GermanyRegions, trains: GermanyTrains }

/** Buses are not ranked by line. */
const filters = computed(() => STAT_FILTERS.filter((f) => section.value !== 'trains' || hasLineRanking(f)))

const asOf = computed(() => {
  const at = germany.data.value?.at
  return at ? t('germany.asOf', { time: formatTime(at) }) : t('germany.every')
})
/** A week or a month that has not been measured as long yet. */
const daysSoFar = computed(() => {
  const data = germany.data.value
  const wanted = period.value === 'week' ? 7 : period.value === 'month' ? 30 : 0
  return data && data.period === period.value && data.days.length > 0 && data.days.length < wanted ? data.days.length : null
})

const page = ref<HTMLElement>()
const chips = ref<HTMLElement>()
watch(section, () => page.value?.scrollTo({ top: 0 }))
// a chip picked at the edge comes fully into view
watch(filter, async () => {
  await nextTick()
  chips.value?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
})

const tabs = ref<HTMLElement>()
/** Arrow keys go from tab to tab. */
function step(by: number) {
  const next: Section = SECTIONS[(SECTIONS.indexOf(section.value) + by + SECTIONS.length) % SECTIONS.length]
  section.value = next
  void nextTick(() => tabs.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
}
</script>

<template>
  <section ref="page" class="page" :class="{ full: section === 'map' }" :aria-label="t('germany.title')">
    <header class="head">
      <h1>{{ t('germany.title') }}</h1>
      <p class="as-of">
        {{ asOf }}<template v-if="daysSoFar"> · {{ t('germany.daysSoFar', { n: daysSoFar }, daysSoFar) }}</template>
      </p>
    </header>

    <!-- stays in view while the page scrolls -->
    <div class="bar">
      <div class="bar-inner">
        <div ref="tabs" class="tabs" role="tablist" :aria-label="t('germany.sections.label')" @keydown.left.prevent="step(-1)" @keydown.right.prevent="step(1)">
          <button
            v-for="s in SECTIONS"
            :id="`germany-tab-${s}`"
            :key="s"
            class="tab"
            :class="{ on: section === s }"
            type="button"
            role="tab"
            aria-controls="germany-panel"
            :aria-selected="section === s"
            :tabindex="section === s ? 0 : -1"
            @click="section = s"
          >
            {{ t(`germany.sections.${s}`) }}
          </button>
        </div>
        <div class="filters">
          <div class="periods" role="radiogroup" :aria-label="t('germany.period')">
            <button
              v-for="p in STAT_PERIODS"
              :key="p"
              class="period"
              :class="{ on: period === p }"
              type="button"
              role="radio"
              :aria-checked="period === p"
              @click="period = p"
            >
              {{ t(`germany.periods.${p}`) }}
            </button>
          </div>
          <div ref="chips" class="chips" role="radiogroup" :aria-label="t('germany.filter')">
            <button
              v-for="f in filters"
              :key="f"
              class="chip"
              :class="{ on: filter === f }"
              type="button"
              role="radio"
              :aria-checked="filter === f"
              @click="filter = f"
            >
              {{ t(`germany.filters.${f}`) }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <div id="germany-panel" class="panel" role="tabpanel" :aria-labelledby="`germany-tab-${section}`">
      <component :is="PAGES[section]" />
    </div>
  </section>
</template>

<style scoped>
.page {
  position: absolute;
  inset: 0;
  z-index: 45;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--surface-soft);
}

/* the map takes what is left of the screen instead of scrolling along */
.page.full {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.head,
.bar-inner,
.panel {
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
  padding-left: calc(var(--safe-left) + 12px);
  padding-right: calc(var(--safe-right) + 12px);
}

.head {
  flex: none;
  padding-top: calc(var(--safe-top) + 14px);
}

h1 {
  margin: 0 4px;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: -0.01em;
}

.as-of {
  margin: 3px 4px 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-soft);
}

.bar {
  position: sticky;
  top: 0;
  z-index: 5;
  flex: none;
  background: var(--surface-soft);
  border-bottom: 1px solid var(--line);
}

.page.full .bar {
  position: static;
}

.bar-inner {
  padding-top: 8px;
  padding-bottom: 10px;
}

.tabs {
  display: flex;
  gap: 4px;
}

.tab {
  position: relative;
  flex: 1 1 auto;
  min-height: 44px;
  padding: 0 6px;
  border: 0;
  background: none;
  color: var(--ink-soft);
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
}

.tab.on {
  color: var(--ink);
}

.tab.on::after {
  content: '';
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 3px;
  height: 3px;
  border-radius: 2px;
  background: var(--ink);
}

.filters {
  display: grid;
  gap: 8px;
  margin-top: 6px;
}

.periods {
  display: flex;
  padding: 3px;
  border-radius: var(--radius);
  background: var(--line);
}

.period {
  flex: 1 1 0;
  min-width: 0;
  min-height: 34px;
  padding: 0 6px;
  border: 0;
  border-radius: 9px;
  background: none;
  color: var(--ink-soft);
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
}

.period.on {
  background: var(--surface);
  color: var(--ink);
}

.chips {
  display: flex;
  gap: 6px;
  margin: 0 calc(-1 * (var(--safe-right) + 12px)) 0 calc(-1 * (var(--safe-left) + 12px));
  padding: 0 calc(var(--safe-right) + 12px) 0 calc(var(--safe-left) + 12px);
  overflow-x: auto;
  scrollbar-width: none;
}

.chips::-webkit-scrollbar {
  display: none;
}

.chip {
  flex-shrink: 0;
  min-height: 36px;
  padding: 0 13px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--ink-soft);
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
}

.chip.on {
  border-color: var(--ink);
  background: var(--ink);
  color: var(--on-ink);
}

.tab:focus-visible,
.period:focus-visible,
.chip:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: -2px;
}

.panel {
  padding-top: 14px;
  padding-bottom: 32px;
}

.page.full .panel {
  position: relative;
  flex: 1;
  min-height: 0;
  max-width: none;
  padding: 0;
}

@media (min-width: 768px) {
  .head {
    padding-top: 24px;
  }

  h1 {
    font-size: 26px;
  }

  .periods {
    max-width: 420px;
  }

  .chips {
    flex-wrap: wrap;
    margin: 0;
    padding: 0;
  }
}
</style>
