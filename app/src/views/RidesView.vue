<script setup lang="ts">
import type { ModeGroup } from '@shared/types'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import Icon from '@/components/Icon.vue'
import RideRow from '@/components/RideRow.vue'
import { useRideHistory } from '@/composables/useRideHistory'
import { formatNumber, intlLocale, modeLabel } from '@/i18n'
import { formatDuration } from '@/lib/clock'
import { NO_FILTER, filterRides, isFiltered, rideModes, type RideFilter } from '@/lib/rideFilter'
import { PUNCTUAL_SECONDS, rideYears, ridesByMonth } from '@/lib/rideStats'

/** Every ride of the account, by month, to search and filter: text, year, vehicle class, late arrivals. */
const { t } = useI18n()
const router = useRouter()

function back() {
  if (window.history.state?.back) router.back()
  else void router.push('/profil')
}

const { rides, loading, failed, load } = useRideHistory()

/* ---- filter ---- */

const query = ref('')
const year = ref<number | null>(null)
const mode = ref<ModeGroup | null>(null)
const late = ref(false)
const filter = computed<RideFilter>(() => ({ query: query.value, year: year.value, mode: mode.value, late: late.value }))
const filtered = computed(() => isFiltered(filter.value))

function reset() {
  query.value = NO_FILTER.query
  year.value = NO_FILTER.year
  mode.value = NO_FILTER.mode
  late.value = NO_FILTER.late
}

/** Choices only where there is something to choose: two years or more, two vehicle classes or more. */
const years = computed(() => rideYears(rides.value ?? []))
const modes = computed(() => rideModes(rides.value ?? []))
const anyDelay = computed(() => (rides.value ?? []).some((r) => r.arrDelay !== null))
const lateMinutes = PUNCTUAL_SECONDS / 60

const matches = computed(() => (rides.value ? filterRides(rides.value, filter.value) : []))

/** "12 Fahrten · 4 h an Bord" for what the filter lets through */
const summary = computed(() => {
  const n = matches.value.length
  const seconds = matches.value.reduce((sum, r) => sum + r.seconds, 0)
  return t('stats.summary', { rides: t('stats.rides', { n: formatNumber(n) }, n), time: formatDuration(seconds) })
})

/* ---- the list ---- */

const PAGE = 30
const listLimit = ref(PAGE)
watch(filter, () => (listLimit.value = PAGE))

/** Months with their rides, only as many rides as shown so far. */
const listMonths = computed(() => {
  let left = listLimit.value
  const months = []
  for (const group of ridesByMonth(matches.value)) {
    if (left <= 0) break
    months.push({
      key: `${group.year}-${group.month}`,
      title: new Date(group.year, group.month, 1).toLocaleDateString(intlLocale(), { month: 'long', year: 'numeric' }),
      count: group.rides.length,
      shown: group.rides.slice(0, left),
    })
    left -= group.rides.length
  }
  return months
})

const ridesText = (n: number) => t('stats.rides', { n: formatNumber(n) }, n)
</script>

<template>
  <section class="page" :aria-label="t('rides.title')">
    <div class="inner">
      <button class="back" type="button" @click="back">
        <Icon name="chevron" class="back-icon" /> {{ t('common.back') }}
      </button>
      <h1>{{ t('rides.title') }}</h1>

      <p v-if="!rides && loading" class="card muted busy"><Icon name="spinner" /> {{ t('stats.loading') }}</p>
      <p v-else-if="!rides && failed" class="card error" role="alert">
        {{ t('stats.failed') }}
        <button type="button" class="link" @click="load">{{ t('profile.retry') }}</button>
      </p>
      <p v-else-if="rides && !rides.length" class="card muted">{{ t('profile.noRides') }}</p>

      <template v-else-if="rides">
        <div class="filters">
          <label class="field">
            <Icon name="search" class="lead" />
            <input
              v-model="query"
              type="search"
              :placeholder="t('rides.search')"
              autocomplete="off"
              autocorrect="off"
              spellcheck="false"
              enterkeyhint="search"
              :aria-label="t('rides.searchLabel')"
              @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
            />
            <button v-if="query" class="clear" type="button" :aria-label="t('rides.clearSearch')" @click="query = ''">
              <Icon name="close" />
            </button>
          </label>

          <div v-if="years.length > 1" class="chips" role="radiogroup" :aria-label="t('stats.period')">
            <button class="chip" :class="{ on: year === null }" type="button" role="radio" :aria-checked="year === null" @click="year = null">
              {{ t('rides.allYears') }}
            </button>
            <button
              v-for="y in years"
              :key="y"
              class="chip"
              :class="{ on: year === y }"
              type="button"
              role="radio"
              :aria-checked="year === y"
              @click="year = y"
            >
              {{ y }}
            </button>
          </div>

          <!-- late arrivals first: the vehicle classes after it can run off the screen -->
          <div v-if="modes.length > 1 || anyDelay" class="chips">
            <button v-if="anyDelay" class="chip toggle" :class="{ on: late }" type="button" :aria-pressed="late" @click="late = !late">
              <Icon v-if="late" name="check" />
              {{ t('rides.late', { n: lateMinutes }) }}
            </button>
            <span v-if="modes.length > 1 && anyDelay" class="divider" aria-hidden="true" />
            <div v-if="modes.length > 1" class="chip-group" role="radiogroup" :aria-label="t('stats.modes')">
              <button class="chip" :class="{ on: mode === null }" type="button" role="radio" :aria-checked="mode === null" @click="mode = null">
                {{ t('rides.allModes') }}
              </button>
              <button
                v-for="m in modes"
                :key="m"
                class="chip"
                :class="{ on: mode === m }"
                type="button"
                role="radio"
                :aria-checked="mode === m"
                @click="mode = m"
              >
                {{ modeLabel(m) }}
              </button>
            </div>
          </div>
        </div>

        <div class="result" aria-live="polite">
          <span>{{ summary }}</span>
          <button v-if="filtered" type="button" class="link" @click="reset">{{ t('rides.reset') }}</button>
        </div>

        <p v-if="!matches.length" class="card muted">{{ t('rides.none') }}</p>

        <template v-for="m in listMonths" :key="m.key">
          <h2 class="month">
            {{ m.title }} <span class="month-value">{{ ridesText(m.count) }}</span>
          </h2>
          <ul class="card list">
            <RideRow v-for="r in m.shown" :key="r.id" :ride="r" date="day" />
          </ul>
        </template>
        <button v-if="matches.length > listLimit" class="btn more" type="button" @click="listLimit += PAGE">
          {{ t('rides.more') }}
        </button>
      </template>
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

.inner {
  max-width: 720px;
  margin: 0 auto;
  padding: calc(var(--safe-top) + 12px) calc(var(--safe-right) + 12px) 32px calc(var(--safe-left) + 12px);
}

.back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 4px 0 0;
  padding: 6px 4px;
  border: 0;
  background: none;
  color: var(--ink-soft);
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}

.back-icon {
  width: 18px;
  height: 18px;
  transform: rotate(180deg);
}

h1 {
  margin: 6px 4px 12px;
  font-size: 26px;
  font-weight: 900;
  letter-spacing: -0.01em;
}

.card {
  margin: 0;
  padding: 14px;
  border-radius: var(--radius-lg);
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
}

.muted {
  font-weight: 700;
  line-height: 1.45;
  color: var(--ink-soft);
}

.busy {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.busy svg {
  width: 22px;
  height: 22px;
  color: var(--ink-mute);
}

.error {
  background: var(--red-soft);
  border-color: color-mix(in srgb, var(--red) 30%, transparent);
  color: var(--red-dark);
  font-size: 14px;
  font-weight: 800;
  line-height: 1.4;
}

.link {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-weight: 900;
  text-decoration: underline;
  cursor: pointer;
}

/* ---- filters ---- */
.filters {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.field {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 50px;
  padding: 0 7px 0 14px;
  border-radius: var(--radius);
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
  transition: border-color 120ms ease;
}

.field:focus-within {
  border-color: var(--blue);
}

.lead {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

.field input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--ink);
  /* 16px keeps iOS from zooming in on focus */
  font-size: 16px;
  font-weight: 800;
}

.field input::placeholder {
  color: var(--ink-mute);
}

/* the clear button of our own instead of the browser's */
.field input::-webkit-search-cancel-button {
  display: none;
}

.clear {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border: 0;
  border-radius: 12px;
  background: var(--surface-soft);
  color: var(--ink-soft);
}

.clear svg {
  width: 17px;
  height: 17px;
}

.chips,
.chip-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.chips {
  margin: 0 -12px;
  padding: 0 12px 4px;
  overflow-x: auto;
  scrollbar-width: none;
}

.chips::-webkit-scrollbar {
  display: none;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  min-height: 40px;
  padding: 0 14px;
  border-radius: 999px;
  border: 2px solid var(--line);
  border-bottom-width: 3px;
  background: var(--surface);
  color: var(--ink-soft);
  font-size: 14px;
  font-weight: 800;
  white-space: nowrap;
}

.chip.on {
  border-color: var(--blue-dark);
  background: var(--blue);
  color: #fff;
}

.chip.toggle.on {
  border-color: var(--red-dark);
  background: var(--red);
}

.chip svg {
  width: 16px;
  height: 16px;
  stroke-width: 3.2;
}

.chip:focus-visible {
  outline: 3px solid var(--blue-soft);
  outline-offset: 2px;
}

.divider {
  flex-shrink: 0;
  width: 2px;
  height: 26px;
  border-radius: 1px;
  background: var(--line);
}

.result {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 12px;
  margin: 14px 4px 10px;
  font-size: 14px;
  font-weight: 800;
  color: var(--ink-soft);
}

/* ---- list ---- */
.month {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 18px 4px 6px;
  font-size: 13px;
  font-weight: 800;
  color: var(--ink-soft);
}

.result + .month {
  margin-top: 0;
}

.month-value {
  font-weight: 700;
  color: var(--ink-mute);
  white-space: nowrap;
}

.list {
  padding: 0;
  list-style: none;
  overflow: hidden;
}

.more {
  width: 100%;
  margin-top: 12px;
}

@media (min-width: 768px) {
  .inner {
    padding-top: 24px;
  }
}
</style>
