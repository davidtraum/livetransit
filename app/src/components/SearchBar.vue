<script setup lang="ts">
import type { PlaceMatch } from '@shared/types'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { userPosition } from '@/composables/useGeolocation'
import { useHeadsigns } from '@/composables/useHeadsigns'
import { flyTo, mapCenter, searchPin } from '@/composables/useMap'
import { rememberStop } from '@/composables/useStops'
import { following } from '@/composables/useTrip'
import {
  searchVehicles,
  startSearchCoverage,
  stopSearchCoverage,
  vehicleDataVersion,
  type VehicleSearchHit,
} from '@/composables/useVehicles'
import { formatDistance, modeLabel } from '@/i18n'
import { geocode } from '@/lib/api'
import { MODE_STYLE } from '@/lib/theme'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'

const { t } = useI18n()
const router = useRouter()
const input = ref<HTMLInputElement>()
const query = ref('')
const focused = ref(false)
const places = ref<PlaceMatch[]>([])
const vehicleHits = ref<VehicleSearchHit[]>([])
const loading = ref(false)
const searched = ref('')

const { want: wantHeadsigns, headsign } = useHeadsigns()

let debounce: ReturnType<typeof setTimeout> | undefined
let controller: AbortController | null = null

const open = computed(() => focused.value && query.value.trim().length > 0)
// vehicles are listed by where they are heading: load the destinations of those shown
watch([vehicleHits, open], ([hits, on]) => wantHeadsigns(on ? hits.map((h) => h.vehicle.id) : []))

const empty = computed(
  () =>
    !loading.value &&
    searched.value === query.value.trim() &&
    query.value.trim().length >= 2 &&
    places.value.length === 0 &&
    vehicleHits.value.length === 0,
)

watch(query, (raw) => {
  const q = raw.trim()
  clearTimeout(debounce)
  controller?.abort()
  vehicleHits.value = q ? searchVehicles(q, mapCenter()) : []
  // zoomed out, buses/trams/regional trains are not loaded yet: fetch them around the map center
  if (q) startSearchCoverage(mapCenter())
  else stopSearchCoverage()
  if (q.length < 2) {
    places.value = []
    loading.value = false
    return
  }
  loading.value = true
  debounce = setTimeout(async () => {
    controller = new AbortController()
    try {
      places.value = await geocode(q, userPosition.value ?? undefined, controller.signal)
      searched.value = q
    } catch (e) {
      if ((e as Error).name !== 'AbortError') places.value = []
    } finally {
      if (query.value.trim() === q) loading.value = false
    }
  }, 250)
})

// finer tiles arrive in the background: keep the vehicle results up to date
watch(vehicleDataVersion, () => {
  const q = query.value.trim()
  if (q && focused.value) vehicleHits.value = searchVehicles(q, mapCenter())
})

watch(focused, (on) => {
  if (!on) stopSearchCoverage()
  else if (query.value.trim()) startSearchCoverage(mapCenter())
})

function close() {
  focused.value = false
  input.value?.blur()
}

function clear() {
  query.value = ''
  searchPin.value = null
  input.value?.focus()
}

function pickPlace(p: PlaceMatch) {
  query.value = p.name
  close()
  if (p.type === 'STOP') {
    // straight to the departure board; the map flies there on its own
    searchPin.value = null
    rememberStop({ id: p.id, name: p.name, lat: p.lat, lon: p.lon, modes: p.modes, importance: 0 })
    void router.push({ name: 'stop', params: { id: p.id } })
    return
  }
  searchPin.value = { lon: p.lon, lat: p.lat, name: p.name }
  if (router.currentRoute.value.name !== 'home') void router.push({ name: 'home' })
  flyTo(p.lon, p.lat, 14)
}

function pickVehicle(hit: VehicleSearchHit) {
  query.value = ''
  close()
  searchPin.value = null
  void router.push({ name: 'trip', params: { id: hit.vehicle.id } })
  following.value = true
}

function pickFirst() {
  if (vehicleHits.value[0]) pickVehicle(vehicleHits.value[0])
  else if (places.value[0]) pickPlace(places.value[0])
}

function onBlur() {
  // let clicks on results land before the list disappears
  setTimeout(() => (focused.value = false), 150)
}

onBeforeUnmount(() => {
  stopSearchCoverage()
  wantHeadsigns([])
  clearTimeout(debounce)
  controller?.abort()
})
</script>

<template>
  <div class="search" :class="{ open }">
    <label class="field">
      <Icon name="search" class="lead" />
      <input
        ref="input"
        v-model="query"
        type="search"
        :placeholder="t('search.placeholder')"
        autocomplete="off"
        autocorrect="off"
        spellcheck="false"
        enterkeyhint="search"
        :aria-label="t('search.label')"
        @focus="focused = true"
        @blur="onBlur"
        @keydown.esc="close"
        @keydown.enter.prevent="pickFirst"
      />
      <Icon v-if="loading" name="spinner" class="trail" />
      <button v-else-if="query" class="clear" type="button" :aria-label="t('search.clear')" @mousedown.prevent @click="clear">
        <Icon name="close" />
      </button>
    </label>

    <div v-if="open && (vehicleHits.length || places.length || empty)" class="results">
      <section v-if="vehicleHits.length">
        <h3>{{ t('search.vehicles') }}</h3>
        <button v-for="hit in vehicleHits" :key="hit.vehicle.id" class="row" type="button" @click="pickVehicle(hit)">
          <LineBadge :mode="hit.vehicle.mode" :line="hit.vehicle.line" size="sm" />
          <span class="row-text">
            <span v-if="headsign(hit.vehicle.id) === undefined" class="row-title loading">…</span>
            <span v-else class="row-title">{{ headsign(hit.vehicle.id) ?? modeLabel(hit.vehicle.mode) }}</span>
            <span class="row-sub">
              <template v-if="headsign(hit.vehicle.id) !== null">{{ t('search.destination') }} · </template>{{ t('common.away', { distance: formatDistance(hit.distance) }) }}
            </span>
          </span>
          <Icon name="chevron" class="chev" />
        </button>
      </section>

      <section v-if="places.length">
        <h3>{{ t('search.places') }}</h3>
        <button v-for="p in places" :key="p.id" class="row" type="button" @click="pickPlace(p)">
          <span class="place-icon" :class="{ stop: p.type === 'STOP' }">
            <Icon :name="p.type === 'STOP' ? 'stop' : 'pin'" />
          </span>
          <span class="row-text">
            <span class="row-title">{{ p.name }}</span>
            <span class="row-sub">
              <span v-for="m in p.modes.slice(0, 5)" :key="m" class="mode-dot" :style="{ background: MODE_STYLE[m].color }" :title="modeLabel(m)" />
              {{ p.area ?? '' }}
            </span>
          </span>
        </button>
      </section>

      <p v-if="empty" class="empty">{{ t('search.empty') }}</p>
    </div>
  </div>
</template>

<style scoped>
.search {
  position: relative;
  width: 100%;
}

.field {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 54px;
  padding: 0 8px 0 16px;
  border-radius: var(--radius);
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-float);
  transition: border-color 120ms ease;
}

.search.open .field,
.field:focus-within {
  border-color: var(--blue);
}

.lead,
.trail {
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

.trail {
  margin-right: 8px;
}

input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: 0;
  outline: 0;
  background: transparent;
  font-size: 17px;
  font-weight: 700;
}

input::placeholder {
  color: var(--ink-mute);
}

input::-webkit-search-cancel-button {
  display: none;
}

.clear {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 12px;
  background: var(--surface-soft);
  color: var(--ink-soft);
}

.clear svg {
  width: 18px;
  height: 18px;
}

.results {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  right: 0;
  max-height: min(60vh, 460px);
  overflow-y: auto;
  padding: 8px;
  border-radius: var(--radius-lg);
  border: 2px solid var(--line);
  background: var(--surface);
  box-shadow: var(--shadow-float);
  animation: pop-in 140ms ease-out;
}

h3 {
  margin: 8px 10px 4px;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-mute);
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px;
  border: 0;
  border-radius: 14px;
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
  font-weight: 800;
  font-size: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-title.loading {
  color: var(--ink-mute);
}

.row-sub {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-soft);
}

.mode-dot {
  width: 9px;
  height: 9px;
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

.place-icon.stop {
  background: var(--blue-soft);
  color: var(--blue-dark);
}

.place-icon svg {
  width: 20px;
  height: 20px;
}

.chev {
  width: 18px;
  height: 18px;
  color: var(--ink-mute);
}

.empty {
  margin: 12px;
  font-weight: 700;
  color: var(--ink-soft);
}
</style>
