<script setup lang="ts">
import type { RideRecord } from '@shared/types'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import BarChart, { type Bar } from '@/components/BarChart.vue'
import Icon from '@/components/Icon.vue'
import LineBadge from '@/components/LineBadge.vue'
import RideRow from '@/components/RideRow.vue'
import { accountReady, checkSession, signedIn } from '@/composables/useAccount'
import { formatDistance, formatNumber, intlLocale, modeLabel } from '@/i18n'
import { fetchRides } from '@/lib/api'
import { formatDuration, serverNow } from '@/lib/clock'
import { rideStats, rideYears, ridesByMonth, ridesInPeriod, type StatsPeriod, type TimeStats } from '@/lib/rideStats'
import { MODE_STYLE } from '@/lib/theme'

/** Statistics over all rides of the account: totals, months, vehicle classes, lines, routes, records and the full list. */
const { t } = useI18n()
const route = useRoute()
const router = useRouter()

function back() {
  if (window.history.state?.back) router.back()
  else void router.push('/profil')
}

/* ---- loading ---- */

const rides = shallowRef<RideRecord[] | null>(null)
const loading = ref(false)
const failed = ref(false)
/** "now" of the statistics: when the rides were loaded */
const now = ref(serverNow())
let controller: AbortController | null = null

async function load() {
  controller?.abort()
  const c = (controller = new AbortController())
  loading.value = true
  failed.value = false
  try {
    const history = await fetchRides(c.signal)
    now.value = serverNow()
    rides.value = history.rides
  } catch (e) {
    if (c.signal.aborted) return
    if (!checkSession(e)) failed.value = true
  } finally {
    if (controller === c) loading.value = false
  }
}

// only for the signed-in: without an account there is nothing to show
watch(
  [accountReady, signedIn],
  ([ready, inside]) => {
    if (!ready) return
    if (!inside) void router.replace('/profil')
    else if (!rides.value && !loading.value) void load()
  },
  { immediate: true },
)

onBeforeUnmount(() => controller?.abort())

/* ---- period ---- */

const periodKey = ref<'recent' | 'all' | number>('recent')
const period = computed<StatsPeriod>(() =>
  typeof periodKey.value === 'number' ? { kind: 'year', year: periodKey.value } : { kind: periodKey.value },
)
const periods = computed(() => [
  { key: 'recent' as const, label: t('stats.recent') },
  { key: 'all' as const, label: t('stats.all') },
  ...rideYears(rides.value ?? []).map((year) => ({ key: year, label: String(year) })),
])

const stats = computed(() => (rides.value ? rideStats(rides.value, period.value, now.value) : null))
const periodRides = computed(() => (rides.value ? ridesInPeriod(rides.value, period.value, now.value) : []))

/* ---- formatting ---- */

const ridesText = (n: number) => t('stats.rides', { n: formatNumber(n) }, n)
const minutesText = (seconds: number) => {
  const m = seconds / 60
  return t('time.minutes', { m: formatNumber(m, m < 10 && !Number.isInteger(m) ? 1 : 0) })
}
const percent = (share: number) => share.toLocaleString(intlLocale(), { style: 'percent', maximumFractionDigits: 0 })

/** More months than fit side by side (everything, over years): the charts go by year instead. */
const MAX_MONTH_BARS = 24
const byYear = computed(() => (stats.value?.months.length ?? 0) > MAX_MONTH_BARS)
const buckets = computed<TimeStats[]>(() => (byYear.value ? stats.value?.years : stats.value?.months) ?? [])

function timeBars(value: (b: TimeStats) => number | null): Bar[] {
  const all = buckets.value
  const severalYears = all.some((b) => b.year !== all[0].year)
  return all.map((b) => {
    if (b.month === null) return { key: String(b.year), label: String(b.year), title: String(b.year), value: value(b) }
    const date = new Date(b.year, b.month, 1)
    return {
      key: `${b.year}-${b.month}`,
      label: date.toLocaleDateString(intlLocale(), { month: 'narrow' }),
      title: date.toLocaleDateString(intlLocale(), { month: 'long', year: 'numeric' }),
      value: value(b),
      group: severalYears ? String(b.year) : undefined,
    }
  })
}

/** Time in minutes while short, in hours once a month (or year) has more than two. */
const timeInHours = computed(() => Math.max(0, ...buckets.value.map((b) => b.seconds)) > 2 * 3600)
const timeChart = computed(() => {
  const unit = timeInHours.value ? 3600 : 60
  return {
    bars: timeBars((b) => b.seconds / unit),
    format: (v: number) => formatDuration(v * unit),
    axis: (v: number) => {
      const n = formatNumber(v, Number.isInteger(v) ? 0 : 1)
      return timeInHours.value ? t('time.hours', { h: n }) : t('time.minutes', { m: n })
    },
  }
})

const delayAxis = (minutes: number) => t('time.minutes', { m: formatNumber(minutes, Number.isInteger(minutes) ? 0 : 1) })

const weekdayBars = computed<Bar[]>(() =>
  (stats.value?.weekdays ?? []).map((n, i) => {
    // 1 January 2024 was a Monday
    const day = new Date(2024, 0, 1 + i)
    return {
      key: String(i),
      label: day.toLocaleDateString(intlLocale(), { weekday: 'short' }).replace(/\.$/, ''),
      title: day.toLocaleDateString(intlLocale(), { weekday: 'long' }),
      value: n,
    }
  }),
)

const maxModeRides = computed(() => Math.max(1, ...(stats.value?.modes ?? []).map((m) => m.rides)))

const records = computed(() => {
  const s = stats.value
  if (!s) return []
  return [
    { id: 'longest', label: t('stats.longest'), ride: s.longest, value: s.longest ? formatDuration(Math.floor(s.longest.seconds / 60) * 60) : '' },
    { id: 'farthest', label: t('stats.farthest'), ride: s.farthest, value: s.farthest?.meters ? formatDistance(s.farthest.meters) : '' },
    {
      id: 'delayed',
      label: t('stats.mostDelayed'),
      ride: s.mostDelayed,
      value: s.mostDelayed?.arrDelay ? t('delay.late', { n: Math.round(s.mostDelayed.arrDelay / 60) }) : '',
    },
  ].filter((r): r is { id: string; label: string; ride: RideRecord; value: string } => r.ride !== null)
})

/** The record whose ride is shown in full; the others only show line and value. */
const openRecord = ref<string | null>(null)

/* ---- the list of all rides ---- */

const PAGE = 30
const listLimit = ref(PAGE)
watch(period, () => (listLimit.value = PAGE))

/** Months with their rides, only as many rides as shown so far. */
const listMonths = computed(() => {
  let left = listLimit.value
  const months = []
  for (const group of ridesByMonth(periodRides.value)) {
    if (left <= 0) break
    months.push({
      ...group,
      key: `${group.year}-${group.month}`,
      title: new Date(group.year, group.month, 1).toLocaleDateString(intlLocale(), { month: 'long', year: 'numeric' }),
      count: group.rides.length,
      shown: group.rides.slice(0, left),
    })
    left -= group.rides.length
  }
  return months
})

// "all rides" in the profile jumps straight to the list
const listEl = ref<HTMLElement>()
watch(rides, async (r) => {
  if (!r || route.query.show !== 'rides') return
  await nextTick()
  listEl.value?.scrollIntoView({ block: 'start' })
})
</script>

<template>
  <section class="page" :aria-label="t('stats.title')">
    <div class="inner">
      <button class="back" type="button" @click="back">
        <Icon name="chevron" class="back-icon" /> {{ t('common.back') }}
      </button>
      <h1>{{ t('stats.title') }}</h1>

      <p v-if="!rides && loading" class="card muted busy"><Icon name="spinner" /> {{ t('stats.loading') }}</p>
      <p v-else-if="!rides && failed" class="card error" role="alert">
        {{ t('stats.failed') }}
        <button type="button" class="link" @click="load">{{ t('profile.retry') }}</button>
      </p>
      <p v-else-if="rides && !rides.length" class="card muted">{{ t('profile.noRides') }}</p>

      <template v-else-if="stats">
        <!-- one filter row: scopes everything below it -->
        <div class="periods" role="radiogroup" :aria-label="t('stats.period')">
          <button
            v-for="p in periods"
            :key="p.key"
            class="period"
            :class="{ on: periodKey === p.key }"
            type="button"
            role="radio"
            :aria-checked="periodKey === p.key"
            @click="periodKey = p.key"
          >
            {{ p.label }}
          </button>
        </div>

        <p v-if="!stats.rides" class="card muted">{{ t('stats.empty') }}</p>

        <template v-else>
          <div class="tiles">
            <div class="tile">
              <span class="tile-label">{{ t('stats.ridesLabel') }}</span>
              <span class="tile-value">{{ formatNumber(stats.rides) }}</span>
            </div>
            <div class="tile">
              <span class="tile-label">{{ t('stats.time') }}</span>
              <span class="tile-value">{{ formatDuration(stats.seconds) }}</span>
            </div>
            <div class="tile">
              <span class="tile-label">{{ t('stats.distance') }}</span>
              <span class="tile-value">{{ stats.meters ? formatDistance(stats.meters) : '–' }}</span>
              <span v-if="!stats.meters" class="tile-sub">{{ t('stats.distanceNone') }}</span>
              <span v-else-if="periodRides.some((r) => r.meters === null)" class="tile-sub">
                {{ t('stats.distancePartly', { n: periodRides.filter((r) => r.meters !== null).length, total: stats.rides }) }}
              </span>
            </div>
            <div class="tile">
              <span class="tile-label">{{ t('stats.delay') }}</span>
              <span class="tile-value">{{ stats.avgDelay === null ? '–' : minutesText(stats.avgDelay) }}</span>
              <span class="tile-sub">
                {{ stats.avgDelay === null ? t('stats.noDelay') : t('stats.delaySub', { n: stats.delayRides }, stats.delayRides) }}
              </span>
            </div>
            <div class="tile">
              <span class="tile-label">{{ t('stats.punctual') }}</span>
              <span class="tile-value">{{ stats.punctuality === null ? '–' : percent(stats.punctuality) }}</span>
              <span class="tile-sub">{{ stats.punctuality === null ? t('stats.noDelay') : t('stats.punctualSub') }}</span>
            </div>
            <div class="tile">
              <span class="tile-label">{{ t('stats.points') }}</span>
              <span class="tile-value">{{ formatNumber(stats.points) }}</span>
            </div>
          </div>

          <h2 class="section">{{ byYear ? t('stats.perYear') : t('stats.perMonth') }}</h2>
          <div class="charts">
            <BarChart
              :title="t('stats.ridesLabel')"
              :bars="timeBars((m) => m.rides)"
              :format="ridesText"
              :axis="(v) => formatNumber(v)"
              :summary="ridesText(stats.rides)"
              whole
            />
            <BarChart
              :title="t('stats.time')"
              :bars="timeChart.bars"
              :format="timeChart.format"
              :axis="timeChart.axis"
              :summary="formatDuration(stats.seconds)"
            />
            <BarChart
              :title="t('stats.distance')"
              :bars="timeBars((m) => m.meters / 1000)"
              :format="(v) => formatDistance(v * 1000)"
              :axis="(v) => formatDistance(v * 1000)"
              :summary="stats.meters ? formatDistance(stats.meters) : '–'"
            />
            <BarChart
              :title="t('stats.delayPerMonth')"
              :bars="timeBars((m) => (m.avgDelay === null ? null : m.avgDelay / 60))"
              :format="(v) => minutesText(v * 60)"
              :axis="delayAxis"
              :summary="stats.avgDelay === null ? t('stats.noData') : t('stats.average', { value: minutesText(stats.avgDelay) })"
            />
          </div>

          <h2 class="section">{{ t('stats.modes') }}</h2>
          <ul class="card list">
            <li v-for="m in stats.modes" :key="m.mode" class="mode">
              <div class="mode-head">
                <span class="mode-name">{{ modeLabel(m.mode) }}</span>
                <span class="mode-value">{{ ridesText(m.rides) }} · {{ formatDuration(m.seconds) }}</span>
              </div>
              <span class="mode-track">
                <span class="mode-bar" :style="{ width: `${(100 * m.rides) / maxModeRides}%`, background: MODE_STYLE[m.mode].dark }" />
              </span>
            </li>
          </ul>

          <h2 class="section">{{ t('stats.weekdays') }}</h2>
          <BarChart
            :title="t('stats.ridesLabel')"
            :bars="weekdayBars"
            :format="ridesText"
            :axis="(v) => formatNumber(v)"
            :summary="ridesText(stats.rides)"
            whole
          />

          <h2 class="section">{{ t('stats.lines') }}</h2>
          <ul class="card list">
            <li v-for="l in stats.lines" :key="`${l.mode}|${l.line}`" class="row">
              <LineBadge :mode="l.mode" :line="l.line" size="sm" />
              <span class="row-text">{{ formatDuration(l.seconds) }}</span>
              <span class="count">{{ ridesText(l.rides) }}</span>
            </li>
          </ul>

          <template v-if="stats.routes.length">
            <h2 class="section">{{ t('stats.routes') }}</h2>
            <ul class="card list">
              <li v-for="r in stats.routes" :key="`${r.from}|${r.to}`" class="row">
                <span class="row-text route">{{ r.from }} → {{ r.to }}</span>
                <span class="count">{{ ridesText(r.rides) }}</span>
              </li>
            </ul>
          </template>

          <h2 class="section">{{ t('stats.records') }}</h2>
          <ul class="card list">
            <li v-for="r in records" :key="r.id" class="record" :class="{ open: openRecord === r.id }">
              <button
                class="row record-head"
                type="button"
                :aria-expanded="openRecord === r.id"
                @click="openRecord = openRecord === r.id ? null : r.id"
              >
                <LineBadge :mode="r.ride.mode" :line="r.ride.line" size="sm" />
                <span class="row-text">{{ r.label }}</span>
                <span class="count">{{ r.value }}</span>
                <Icon name="chevron" class="record-chevron" />
              </button>
              <ul v-if="openRecord === r.id" class="record-ride">
                <RideRow :ride="r.ride" date="full" />
              </ul>
            </li>
          </ul>

          <h2 ref="listEl" class="section">{{ t('stats.list') }}</h2>
          <template v-for="m in listMonths" :key="m.key">
            <h3 class="sub">
              {{ m.title }} <span class="sub-value">{{ ridesText(m.count) }}</span>
            </h3>
            <ul class="card list">
              <RideRow v-for="r in m.shown" :key="r.id" :ride="r" date="day" />
            </ul>
          </template>
          <button v-if="periodRides.length > listLimit" class="btn more" type="button" @click="listLimit += PAGE">
            {{ t('stats.more') }}
          </button>
        </template>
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

.section {
  margin: 22px 4px 10px;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-mute);
  scroll-margin-top: 12px;
}

.sub {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 14px 4px 6px;
  font-size: 13px;
  font-weight: 800;
  color: var(--ink-soft);
}

.section + .sub {
  margin-top: 0;
}

.sub-value {
  font-weight: 700;
  color: var(--ink-mute);
  white-space: nowrap;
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
  font-weight: 900;
  text-decoration: underline;
}

/* ---- period ---- */
.periods {
  display: flex;
  gap: 8px;
  margin: 0 -12px 12px;
  padding: 0 12px 4px;
  overflow-x: auto;
  scrollbar-width: none;
}

.periods::-webkit-scrollbar {
  display: none;
}

.period {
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

.period.on {
  border-color: var(--blue-dark);
  background: var(--blue);
  color: #fff;
}

.period:focus-visible {
  outline: 3px solid var(--blue-soft);
  outline-offset: 2px;
}

/* ---- tiles ---- */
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
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
}

.tile-label {
  font-size: 13px;
  font-weight: 800;
  color: var(--ink-soft);
}

.tile-value {
  font-size: 24px;
  font-weight: 900;
  line-height: 1.2;
  overflow-wrap: anywhere;
}

.tile-sub {
  font-size: 12px;
  font-weight: 700;
  line-height: 1.35;
  color: var(--ink-soft);
}

.charts {
  display: grid;
  gap: 10px;
}

/* ---- lists ---- */
.list {
  padding: 0;
  list-style: none;
  overflow: hidden;
}

.mode {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 11px 14px;
}

.mode + .mode,
.row + .row {
  border-top: 2px solid var(--line);
}

.mode-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}

.mode-name {
  font-size: 15px;
  font-weight: 800;
}

.mode-value {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-soft);
  white-space: nowrap;
}

.mode-track {
  display: block;
  height: 10px;
}

.mode-bar {
  display: block;
  height: 100%;
  min-width: 4px;
  border-radius: 0 4px 4px 0;
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 48px;
  padding: 8px 14px;
}

.row-text {
  flex: 1;
  min-width: 0;
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-soft);
}

.row-text.route {
  overflow-wrap: anywhere;
  font-size: 15px;
  font-weight: 800;
  color: var(--ink);
}

.count {
  flex-shrink: 0;
  font-size: 14px;
  font-weight: 900;
  white-space: nowrap;
}

/* ---- records ---- */
.record + .record {
  border-top: 2px solid var(--line);
}

.record-head {
  width: 100%;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.record-head:focus-visible {
  outline: 3px solid var(--blue-soft);
  outline-offset: -3px;
}

.record-head .row-text {
  color: var(--ink);
  font-weight: 800;
}

.record-chevron {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  color: var(--ink-mute);
  transition: transform 0.15s;
}

.record.open .record-chevron {
  transform: rotate(90deg);
}

.record-ride {
  margin: 0;
  padding: 0;
  list-style: none;
  border-top: 2px dashed var(--line);
  background: var(--surface-soft);
}

.more {
  width: 100%;
  margin-top: 12px;
}

@media (min-width: 560px) {
  .tiles {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .charts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 768px) {
  .inner {
    padding-top: 24px;
  }
}
</style>
