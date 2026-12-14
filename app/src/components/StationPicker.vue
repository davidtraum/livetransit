<script setup lang="ts">
import { stationsFirst, type NearbyStop } from '@shared/nearby'
import { orderPlaces } from '@shared/places'
import type { PlaceMatch, StopMarker } from '@shared/types'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { locate, locationMessageKey, userPosition } from '@/composables/useGeolocation'
import { clearRecentPlaces, nearbyTab, recentPlaces, type NearbyTab, type PlannerPlace } from '@/composables/usePlanner'
import { findNearbyStops } from '@/composables/useStops'
import { formatDistance, formatNumber, modeLabel } from '@/i18n'
import { geocode } from '@/lib/api'
import { onBack } from '@/lib/back'
import { matchRecents } from '@/lib/recents'
import { MODE_STYLE } from '@/lib/theme'
import Icon from './Icon.vue'
import NearbyMap from './NearbyMap.vue'

/**
 * Full-screen dialog to pick a station or address (a centered panel on wide
 * screens). Besides the search it offers "Mein Standort" and, like the DB
 * Navigator, the stations around the user, as a list or on a map.
 */
const props = defineProps<{
  title: string
  /** the place picked so far, left out of the history */
  current: PlannerPlace | null
  /** offers "Mein Standort" */
  allowMine?: boolean
  /** only stations, no addresses (via stops: the upstream takes stop ids only) */
  stopsOnly?: boolean
}>()
const emit = defineEmits<{ pick: [place: PlannerPlace]; close: [] }>()
const { t } = useI18n()

const input = ref<HTMLInputElement>()
const text = ref('')
const results = ref<PlaceMatch[]>([])
const loading = ref(false)
const searched = ref('')

let debounce: ReturnType<typeof setTimeout> | undefined
let controller: AbortController | null = null

const query = computed(() => text.value.trim())

watch(query, (q) => {
  clearTimeout(debounce)
  controller?.abort()
  if (q.length < 2) {
    results.value = []
    loading.value = false
    return
  }
  loading.value = true
  debounce = setTimeout(async () => {
    controller = new AbortController()
    try {
      results.value = await geocode(q, userPosition.value ?? undefined, controller.signal)
      searched.value = q
    } catch (e) {
      if ((e as Error).name !== 'AbortError') results.value = []
    } finally {
      if (query.value === q) loading.value = false
    }
  }, 220)
})

const searching = computed(() => query.value.length >= 2)
const allowed = (p: { type: PlaceMatch['type'] }) => !props.stopsOnly || p.type === 'STOP'
const recents = computed(() => recentPlaces.value.filter((r) => r.id !== props.current?.id && allowed(r)))
/** stations first, then bus and tram stops, addresses and places last */
const matches = computed(() => orderPlaces(results.value.filter(allowed)))
/** recent stations that fit the typed text, listed above the search results */
const recentMatches = computed(() => (searching.value ? matchRecents(recents.value, query.value).slice(0, 3) : []))
const otherResults = computed(() => matches.value.filter((r) => !recentMatches.value.some((m) => m.id === r.id)))
/**
 * The rows of the search: the recent matches on top, with the icon of their
 * type like any other result and only a small history mark behind them. The
 * stored entries have no modes: those come from the search when it found them too.
 */
const searchRows = computed(() => {
  const found = new Map(matches.value.map((m) => [m.id, m]))
  return [
    ...recentMatches.value.map((p) => ({ ...p, modes: found.get(p.id)?.modes ?? [], recent: true })),
    ...otherResults.value.map((p) => ({ ...p, recent: false })),
  ]
})
const empty = computed(
  () => !loading.value && searched.value === query.value && matches.value.length === 0 && recentMatches.value.length === 0,
)
/** the search found addresses, but only stations can be picked here */
const onlyAddresses = computed(() => empty.value && props.stopsOnly && results.value.length > 0)

function pick(p: PlannerPlace) {
  // keep only what the search needs (it is stored)
  emit('pick', { id: p.id, name: p.name, type: p.type, lat: p.lat, lon: p.lon, area: p.area, mine: p.mine })
}

function pickMine() {
  const pos = userPosition.value
  pick({ id: 'mine', name: t('common.myLocation'), type: 'PLACE', lat: pos?.lat ?? 0, lon: pos?.lon ?? 0, area: null, mine: true })
}

function pickFirst() {
  const first = recentMatches.value[0] ?? matches.value[0]
  if (first) pick(first)
}

function clearText() {
  text.value = ''
  input.value?.focus()
}

/* ---- stations nearby ---- */

/** how far "Haltestellen in der Nähe" looks (meters) and how many stations it lists */
const NEARBY_RADIUS = 2000
const NEARBY_LIMIT = 15

const view = ref<'search' | 'nearby'>('search')
const nearbyState = ref<'locating' | 'loading' | 'list' | 'noLocation' | 'failed'>('locating')
const locationError = ref('location.unavailable')
const nearby = shallowRef<NearbyStop[]>([])
/** where the stations were searched around */
const nearbyFrom = shallowRef<{ lat: number; lon: number } | null>(null)
/** the station tapped on the map, shown below it to be picked */
const mapSelected = ref<string | null>(null)
const mapSelectedStop = computed(() => nearby.value.find((n) => n.stop.id === mapSelected.value) ?? null)
let nearbyController: AbortController | null = null
let releaseNearbyBack: (() => void) | null = null

function showNearby() {
  view.value = 'nearby'
  releaseNearbyBack ??= onBack(leaveNearby)
  void loadNearby()
}

async function loadNearby() {
  nearbyController?.abort()
  const ctl = (nearbyController = new AbortController())
  nearby.value = []
  mapSelected.value = null
  nearbyState.value = 'locating'
  let pos
  try {
    // the position is kept up to date once it has been located
    pos = userPosition.value ?? (await locate())
  } catch (e) {
    if (ctl.signal.aborted) return
    locationError.value = locationMessageKey(e)
    nearbyState.value = 'noLocation'
    return
  }
  if (ctl.signal.aborted) return
  nearbyState.value = 'loading'
  nearbyFrom.value = { lat: pos.lat, lon: pos.lon }
  try {
    // the nearest ones, stations listed before bus and tram stops
    nearby.value = stationsFirst(await findNearbyStops(pos, NEARBY_RADIUS, NEARBY_LIMIT, ctl.signal))
    nearbyState.value = 'list'
  } catch {
    if (!ctl.signal.aborted) nearbyState.value = 'failed'
  }
}

function leaveNearby() {
  nearbyController?.abort()
  releaseNearbyBack?.()
  releaseNearbyBack = null
  view.value = 'search'
  void nextTick(() => input.value?.focus())
}

function selectNearbyTab(tab: NearbyTab) {
  nearbyTab.value = tab
}

function pickStop(s: StopMarker) {
  pick({ id: s.id, name: s.name, type: 'STOP', lat: s.lat, lon: s.lon, area: null })
}

const modeNames = (s: StopMarker) => s.modes.map(modeLabel).join(' · ')

const close = () => emit('close')
/** header button and Escape: out of the nearby list first, then out of the dialog */
const back = () => (view.value === 'nearby' ? leaveNearby() : close())
const releaseBack = onBack(close)

onMounted(() => void nextTick(() => input.value?.focus()))

onBeforeUnmount(() => {
  releaseBack()
  releaseNearbyBack?.()
  clearTimeout(debounce)
  controller?.abort()
  nearbyController?.abort()
})
</script>

<template>
  <div class="backdrop" @click.self="close" @keydown.esc="back">
    <section class="dialog" :class="{ tall: view === 'nearby' }" role="dialog" aria-modal="true" aria-labelledby="picker-title">
      <header>
        <button v-if="view === 'nearby'" class="close" type="button" :aria-label="t('common.back')" @click="leaveNearby">
          <Icon name="chevron" class="back-icon" />
        </button>
        <button v-else class="close" type="button" :aria-label="t('common.close')" @click="close"><Icon name="close" /></button>
        <h2 id="picker-title">{{ view === 'nearby' ? t('planner.nearby.title') : title }}</h2>
      </header>

      <template v-if="view === 'nearby'">
        <div class="tabs" role="tablist" :aria-label="t('planner.nearby.title')">
          <button
            id="nearby-tab-list"
            class="tab"
            :class="{ active: nearbyTab === 'list' }"
            type="button"
            role="tab"
            :aria-selected="nearbyTab === 'list'"
            aria-controls="nearby-panel"
            @click="selectNearbyTab('list')"
          >
            <Icon name="list" />
            <span class="tab-label">{{ t('planner.nearby.tabs.list') }}</span>
          </button>
          <button
            id="nearby-tab-map"
            class="tab"
            :class="{ active: nearbyTab === 'map' }"
            type="button"
            role="tab"
            :aria-selected="nearbyTab === 'map'"
            aria-controls="nearby-panel"
            @click="selectNearbyTab('map')"
          >
            <Icon name="map" />
            <span class="tab-label">{{ t('planner.nearby.tabs.map') }}</span>
          </button>
        </div>

        <div
          v-if="nearbyState !== 'list' || nearbyTab === 'list' || !nearbyFrom"
          id="nearby-panel"
          class="list"
          role="tabpanel"
          :aria-labelledby="`nearby-tab-${nearbyTab}`"
          aria-live="polite"
        >
          <p v-if="nearbyState === 'locating' || nearbyState === 'loading'" class="status">
            <Icon name="spinner" />
            {{ t(nearbyState === 'locating' ? 'planner.nearby.locating' : 'planner.nearby.loading') }}
          </p>
          <div v-else-if="nearbyState === 'noLocation' || nearbyState === 'failed'" class="status-block">
            <p>{{ t(nearbyState === 'noLocation' ? locationError : 'planner.nearby.failed') }}</p>
            <button class="btn" type="button" @click="loadNearby">{{ t('planner.retry') }}</button>
          </div>
          <template v-else>
            <button v-for="n in nearby" :key="n.stop.id" class="row" type="button" @click="pickStop(n.stop)">
              <span class="place-icon stop"><Icon name="stop" /></span>
              <span class="row-text">
                <span class="row-title">{{ n.stop.name }}</span>
                <span class="row-sub">
                  <span v-for="m in n.stop.modes.slice(0, 5)" :key="m" class="mode-dot" :style="{ background: MODE_STYLE[m].color }" />
                  <span class="row-modes">{{ modeNames(n.stop) }}</span>
                </span>
              </span>
              <span class="row-distance">{{ formatDistance(n.distance) }}</span>
            </button>
            <p v-if="nearby.length === 0" class="empty">{{ t('planner.nearby.none', { km: formatNumber(NEARBY_RADIUS / 1000) }) }}</p>
          </template>
        </div>

        <div v-else id="nearby-panel" class="map-panel" role="tabpanel" aria-labelledby="nearby-tab-map">
          <div class="map-box">
            <NearbyMap
              :stops="nearby"
              :from="nearbyFrom"
              :position="userPosition"
              :selected="mapSelected"
              @select="mapSelected = $event"
            />
          </div>
          <div class="map-footer" aria-live="polite">
            <button v-if="mapSelectedStop" class="row" type="button" @click="pickStop(mapSelectedStop.stop)">
              <span class="place-icon stop"><Icon name="stop" /></span>
              <span class="row-text">
                <span class="row-title">{{ mapSelectedStop.stop.name }}</span>
                <span class="row-sub">
                  <span
                    v-for="m in mapSelectedStop.stop.modes.slice(0, 5)"
                    :key="m"
                    class="mode-dot"
                    :style="{ background: MODE_STYLE[m].color }"
                  />
                  <span class="row-modes">{{ modeNames(mapSelectedStop.stop) }}</span>
                </span>
              </span>
              <span class="row-distance">{{ formatDistance(mapSelectedStop.distance) }}</span>
              <Icon name="chevron" class="row-chevron" />
            </button>
            <p v-else class="map-hint">
              {{ nearby.length ? t('planner.nearby.mapHint') : t('planner.nearby.none', { km: formatNumber(NEARBY_RADIUS / 1000) }) }}
            </p>
          </div>
        </div>
      </template>

      <template v-else>
        <div class="search">
          <Icon name="pin" class="lead" />
          <input
            ref="input"
            v-model="text"
            type="search"
            :placeholder="t(stopsOnly ? 'planner.stopSearch' : 'planner.placeSearch')"
            :aria-label="t(stopsOnly ? 'planner.stopSearch' : 'planner.placeSearch')"
            autocomplete="off"
            autocorrect="off"
            spellcheck="false"
            enterkeyhint="search"
            @keydown.enter.prevent="pickFirst"
          />
          <Icon v-if="loading" name="spinner" class="trail" />
          <button v-else-if="text" class="clear" type="button" :aria-label="t('planner.clearField', { field: t(stopsOnly ? 'planner.stopSearch' : 'planner.placeSearch') })" @click="clearText">
            <Icon name="close" />
          </button>
        </div>

        <div class="list" role="listbox">
          <template v-if="!searching">
            <button v-if="allowMine" class="row" type="button" @click="pickMine">
              <span class="place-icon mine"><Icon name="locate" /></span>
              <span class="row-text"><span class="row-title">{{ t('common.myLocation') }}</span></span>
            </button>
            <button class="row" type="button" @click="showNearby">
              <span class="place-icon mine"><Icon name="nearby" /></span>
              <span class="row-text"><span class="row-title">{{ t('planner.nearby.title') }}</span></span>
              <Icon name="chevron" class="row-chevron" />
            </button>
            <template v-if="recents.length">
              <div class="section">
                <h3>{{ t('planner.history') }}</h3>
                <button class="section-action" type="button" :aria-label="t('planner.clearHistory')" :title="t('planner.clearHistory')" @click="clearRecentPlaces">
                  <Icon name="trash" />
                </button>
              </div>
              <button v-for="p in recents" :key="p.id" class="row" type="button" @click="pick(p)">
                <span class="place-icon" :class="{ stop: p.type === 'STOP' }">
                  <Icon :name="p.type === 'STOP' ? 'stop' : 'pin'" />
                </span>
                <span class="row-text">
                  <span class="row-title">{{ p.name }}</span>
                  <span v-if="p.area" class="row-sub">{{ p.area }}</span>
                </span>
              </button>
            </template>
          </template>

          <template v-else>
            <button v-for="p in searchRows" :key="p.id" class="row" type="button" @click="pick(p)">
              <span class="place-icon" :class="{ stop: p.type === 'STOP' }">
                <Icon :name="p.type === 'STOP' ? 'stop' : 'pin'" />
              </span>
              <span class="row-text">
                <span class="row-title">{{ p.name }}</span>
                <span v-if="p.modes.length || p.area" class="row-sub">
                  <span
                    v-for="m in p.modes.slice(0, 5)"
                    :key="m"
                    class="mode-dot"
                    :style="{ background: MODE_STYLE[m].color }"
                    :title="modeLabel(m)"
                  />
                  {{ p.area ?? '' }}
                </span>
              </span>
              <span
                v-if="p.recent"
                class="row-recent"
                role="img"
                :aria-label="t('planner.recentlySearched')"
                :title="t('planner.recentlySearched')"
              >
                <Icon name="history" />
              </span>
            </button>
            <p v-if="empty" class="empty">{{ onlyAddresses ? t('planner.via.onlyStops') : t('common.nothingFound') }}</p>
          </template>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: stretch;
  justify-content: center;
  background: var(--surface-soft);
}

.dialog {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-height: 0;
  background: var(--surface-soft);
}

header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: calc(var(--safe-top) + 10px) calc(var(--safe-right) + 12px) 4px calc(var(--safe-left) + 8px);
}

h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.close {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border: 0;
  border-radius: 50%;
  background: none;
  color: var(--ink);
}

.close:hover {
  background: var(--line);
}

.close svg {
  width: 22px;
  height: 22px;
}

.search {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 56px;
  margin: 8px calc(var(--safe-right) + 12px) 12px calc(var(--safe-left) + 12px);
  padding: 0 10px 0 16px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--surface);
}

.search:focus-within {
  border-color: var(--blue);
}

.lead {
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  color: var(--ink-soft);
}

input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  font-size: 17px;
  font-weight: 600;
}

input::placeholder {
  color: var(--ink-mute);
  font-weight: 500;
}

input::-webkit-search-cancel-button {
  display: none;
}

.trail {
  width: 20px;
  height: 20px;
  margin: 0 8px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

.clear {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border: 0;
  border-radius: 50%;
  background: var(--surface-soft);
  color: var(--ink-soft);
}

.clear svg {
  width: 16px;
  height: 16px;
}

.list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 0 calc(var(--safe-bottom) + 16px);
  border-top: 1px solid var(--line);
  background: var(--surface);
}

.section {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 48px;
  padding: 0 calc(var(--safe-right) + 8px) 0 calc(var(--safe-left) + 18px);
  background: var(--surface-soft);
  border-bottom: 1px solid var(--line);
}

h3 {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-mute);
}

.section-action {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 0;
  border-radius: 50%;
  background: none;
  color: var(--ink-soft);
}

.section-action:hover {
  background: var(--line);
}

.section-action svg {
  width: 20px;
  height: 20px;
}

.row {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  min-height: 64px;
  padding: 8px calc(var(--safe-right) + 16px) 8px calc(var(--safe-left) + 14px);
  border: 0;
  border-bottom: 1px solid var(--line);
  background: transparent;
  text-align: left;
}

.row:hover,
.row:focus-visible {
  background: var(--surface-soft);
  outline: none;
}

.row-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.row-title {
  font-weight: 600;
  font-size: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-sub {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  font-weight: 400;
  color: var(--ink-soft);
}

.mode-dot {
  width: 9px;
  height: 9px;
  flex-shrink: 0;
  border-radius: 50%;
}

.place-icon {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  flex-shrink: 0;
  border-radius: 12px;
  background: var(--surface-soft);
  color: var(--ink-soft);
}

.place-icon.stop,
.place-icon.mine {
  background: var(--blue-soft);
  color: var(--blue-dark);
}

.place-icon svg {
  width: 20px;
  height: 20px;
}

.empty {
  margin: 16px 18px;
  font-weight: 500;
  color: var(--ink-soft);
}

.back-icon {
  transform: rotate(180deg);
}

.row-chevron {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

/* a recent entry in the search: a small mark behind it, the icon in front shows what it is */
.row-recent {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  color: var(--ink-mute);
}

.row-recent svg {
  width: 16px;
  height: 16px;
}

.row-modes {
  min-width: 0;
  margin-left: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-distance {
  flex-shrink: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.status {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 18px;
  font-weight: 500;
  color: var(--ink-soft);
}

.status svg {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

.status-block {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
  margin: 18px;
  font-weight: 500;
  color: var(--ink-soft);
}

.status-block p {
  margin: 0;
}

/* ---- nearby: list | map ---- */
.tabs {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
  margin: 8px calc(var(--safe-right) + 12px) 12px calc(var(--safe-left) + 12px);
  padding: 4px;
  border-radius: var(--radius);
  border: 1px solid var(--line);
  background: var(--surface);
}

.tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  min-height: 40px;
  padding: 0 8px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--ink-soft);
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
}

.tab svg {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}

.tab-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tab:hover {
  background: var(--surface-soft);
}

.tab.active {
  background: var(--surface-soft);
  color: var(--ink);
}

.tab:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: 1px;
}

.map-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  border-top: 1px solid var(--line);
  background: var(--surface);
}

.map-box {
  position: relative;
  flex: 1;
  min-height: 220px;
  overflow: hidden;
}

/* the tapped station, to be picked; the same height with or without one, so the map does not jump */
.map-footer {
  flex-shrink: 0;
  min-height: 66px;
  padding-bottom: var(--safe-bottom);
  border-top: 1px solid var(--line);
  background: var(--surface);
}

.map-footer .row {
  border-bottom: 0;
}

.map-hint {
  display: flex;
  align-items: center;
  min-height: 64px;
  margin: 0;
  padding: 0 calc(var(--safe-right) + 18px) 0 calc(var(--safe-left) + 18px);
  font-weight: 500;
  color: var(--ink-soft);
}

@keyframes slide-up {
  from {
    opacity: 0;
    transform: translateY(24px);
  }
}

@media (max-width: 767px) {
  .backdrop {
    animation: slide-up 180ms ease-out;
  }
}

/* tablets & desktop: a floating panel over a dimmed page */
@media (min-width: 768px) {
  .backdrop {
    align-items: flex-start;
    padding: 8vh 24px 24px;
    background: rgba(0, 0, 0, 0.35);
  }

  .dialog {
    max-width: 560px;
    max-height: min(680px, 84vh);
    overflow: hidden;
    border-radius: var(--radius-lg);
    border: 1px solid var(--line);
    box-shadow: var(--shadow-float);
    animation: pop-in 140ms ease-out;
  }

  header {
    padding: 12px 16px 4px 10px;
  }

  .search,
  .tabs {
    margin: 8px 16px 14px;
  }

  /* stations nearby: as tall as it gets, so switching to the map does not resize the panel */
  .dialog.tall {
    height: min(680px, 84vh);
  }

  .map-footer {
    padding-bottom: 0;
  }

  .map-hint {
    padding: 0 18px;
  }

  .section,
  .row {
    padding-left: 18px;
    padding-right: 12px;
  }

  .list {
    padding-bottom: 0;
  }

  .list > :last-child {
    border-bottom: 0;
  }
}
</style>
