<script setup lang="ts">
import type { Journey } from '@shared/types'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import Icon from '@/components/Icon.vue'
import JourneyCard from '@/components/JourneyCard.vue'
import StationInput from '@/components/StationInput.vue'
import StationPicker from '@/components/StationPicker.vue'
import {
  addVia,
  arriveBy,
  canAddVia,
  canPageEarlier,
  canPageLater,
  forgetSearch,
  formMatchesResult,
  fromPlace,
  journeys,
  page,
  paging,
  planError,
  plannerTab,
  recentSearches,
  removeVia,
  repeatSearch,
  replaceVia,
  resultPlaces,
  search,
  searchedAt,
  searching,
  searchKey,
  setViaStay,
  swapPlaces,
  toPlace,
  VIA_STAYS,
  viaStops,
  when,
  type PlannerPlace,
  type PlannerTab,
  type PlannerVia,
} from '@/composables/usePlanner'
import { followJourney } from '@/composables/useJourney'
import { dropExpiredSaved, isSaved, refreshSaved, savedJourneys, syncSaved, toggleSaved, type SavedLabels } from '@/composables/useSavedJourneys'
import { following } from '@/composables/useTrip'
import { formatDay, formatDuration, sameDay, serverNow } from '@/lib/clock'

/** Second tab: connection search from A to B, like a railway app, and the connections the user saved. */
const { t } = useI18n()
const router = useRouter()
const now = ref(serverNow())
const nowTimer = setInterval(() => {
  now.value = serverNow()
  dropExpiredSaved(now.value)
}, 15_000)
dropExpiredSaved(now.value)
onBeforeUnmount(() => clearInterval(nowTimer))

const pad = (n: number) => String(n).padStart(2, '0')

function toLocalInput(epochSeconds: number): string {
  const d = new Date(epochSeconds * 1000)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** The picker shows the current time while searching "now". */
const whenInput = computed({
  get: () => toLocalInput(when.value ?? now.value),
  set: (v: string) => {
    const ms = new Date(v).getTime() // no offset in the string = local time
    when.value = Number.isFinite(ms) ? Math.floor(ms / 1000) : null
  },
})

const canSearch = computed(() => !!fromPlace.value && !!toPlace.value && !searching.value)

function submit() {
  if (canSearch.value) void search()
}

/* ---- via stops ---- */

const pickingVia = ref(false)
const addViaButton = ref<HTMLButtonElement>()

function pickVia(p: PlannerPlace) {
  addVia(p)
  pickingVia.value = false
}

function closeViaPicker() {
  pickingVia.value = false
  addViaButton.value?.focus()
}

const stayText = (minutes: number) =>
  minutes === 0 ? t('planner.via.noStay') : t('planner.via.stay', { duration: formatDuration(minutes * 60) })

const viaNames = (via: PlannerVia[] | undefined) => (via ?? []).map((v) => v.place.name).join(', ')

/** A connection can be followed in the "Fahrt" tab while it is not over (and has a ride). */
const startable = (j: Journey) => j.legs.some((l) => l.kind === 'transit') && Math.max(j.arr, j.scheduledArr) > now.value

function start(j: Journey, labels: SavedLabels) {
  if (followJourney(j, labels)) void router.push({ name: 'journey' })
}

const resultLabels = (): SavedLabels | null => {
  const places = resultPlaces.value
  return places && { fromLabel: places.from.name, toLabel: places.to.name, via: places.via.map((v) => v.place.name) }
}

function openLive(tripId: string) {
  void router.push({ name: 'trip', params: { id: tripId } })
  following.value = true
}

/** Journeys with a day heading wherever the date changes (and first, unless it is today). */
const rows = computed(() => {
  const out: { journey: Journey; day: string | null }[] = []
  let prev: number | null = null
  for (const j of journeys.value) {
    const first = prev === null
    const changed = prev !== null && !sameDay(prev, j.dep)
    const isToday = sameDay(j.dep, now.value)
    out.push({ journey: j, day: changed || (first && !isToday) ? formatDay(j.dep, now.value) : null })
    prev = j.dep
  }
  return out
})

/* ---- saved connections ---- */

// fresh search results bring new delays and tracks for saved connections
watch(journeys, (list) => refreshSaved(list))

// signed in: what was saved or removed on the other devices of the account
const SAVED_SYNC_MS = 60_000
void syncSaved()
const savedSyncTimer = setInterval(() => document.visibilityState === 'visible' && void syncSaved(), SAVED_SYNC_MS)
onBeforeUnmount(() => clearInterval(savedSyncTimer))

function toggleResult(j: Journey) {
  const labels = resultLabels()
  if (labels) toggleSaved(j, labels)
}

function startResult(j: Journey) {
  const labels = resultLabels()
  if (labels) start(j, labels)
}

/* ---- tabs: search | saved ---- */

function selectTab(tab: PlannerTab) {
  if (tab === plannerTab.value) return
  plannerTab.value = tab
  // what was saved on another device shows up right away
  if (tab === 'saved') void syncSaved()
}

const savedRows = computed(() =>
  savedJourneys.value.map((s) => ({ ...s, day: sameDay(s.journey.dep, now.value) ? null : formatDay(s.journey.dep, now.value) })),
)

const showSkeleton = computed(() => searching.value && journeys.value.length === 0)
</script>

<template>
  <section class="page" :aria-label="t('planner.title')">
    <div class="inner">
      <h1>{{ t('planner.title') }}</h1>

      <div class="tabs" role="tablist" :aria-label="t('planner.title')">
        <button
          id="planner-tab-search"
          class="tab"
          :class="{ active: plannerTab === 'search' }"
          type="button"
          role="tab"
          :aria-selected="plannerTab === 'search'"
          aria-controls="planner-panel-search"
          @click="selectTab('search')"
        >
          <Icon name="search" />
          <span class="tab-label">{{ t('planner.tabs.search') }}</span>
        </button>
        <button
          id="planner-tab-saved"
          class="tab"
          :class="{ active: plannerTab === 'saved' }"
          type="button"
          role="tab"
          :aria-selected="plannerTab === 'saved'"
          aria-controls="planner-panel-saved"
          @click="selectTab('saved')"
        >
          <Icon name="bookmark" class="bookmark" />
          <span class="tab-label">{{ t('planner.tabs.saved') }}</span>
          <span v-if="savedJourneys.length" class="tab-count">{{ savedJourneys.length }}</span>
        </button>
      </div>

      <div v-if="plannerTab === 'search'" id="planner-panel-search" role="tabpanel" aria-labelledby="planner-tab-search">
        <form class="form" @submit.prevent="submit">
          <div class="places">
            <div class="stations">
              <div class="station-row">
                <span class="marker" aria-hidden="true"><span class="m-start" /></span>
                <div class="row-main">
                  <StationInput v-model="fromPlace" :label="t('planner.from')" :title="t('planner.pickFrom')" allow-mine />
                </div>
              </div>
              <div v-for="(v, i) in viaStops" :key="`${i}-${v.place.id}`" class="station-row">
                <span class="marker" aria-hidden="true"><span class="m-via" /></span>
                <div class="row-main">
                  <StationInput
                    :model-value="v.place"
                    :label="t('planner.via.label')"
                    :title="t('planner.via.pick')"
                    stops-only
                    hide-clear
                    @update:model-value="(p) => p && replaceVia(i, p)"
                  />
                  <label class="stay" :class="{ set: v.stay > 0 }" :title="stayText(v.stay)">
                    <Icon name="clock" />
                    <span v-if="v.stay > 0">{{ formatDuration(v.stay * 60) }}</span>
                    <select
                      :value="v.stay"
                      :aria-label="t('planner.via.stayLabel', { place: v.place.name })"
                      @change="setViaStay(i, Number(($event.target as HTMLSelectElement).value))"
                    >
                      <option v-for="m in VIA_STAYS" :key="m" :value="m">{{ stayText(m) }}</option>
                    </select>
                  </label>
                  <button class="remove-via" type="button" :aria-label="t('planner.via.remove', { place: v.place.name })" @click="removeVia(i)">
                    <Icon name="close" />
                  </button>
                </div>
              </div>
              <div class="station-row">
                <span class="marker" aria-hidden="true"><span class="m-end"><Icon name="pin" /></span></span>
                <div class="row-main">
                  <StationInput v-model="toPlace" :label="t('planner.to')" :title="t('planner.pickTo')" />
                </div>
              </div>
            </div>
            <button
              class="icon-btn swap"
              type="button"
              :aria-label="viaStops.length ? t('planner.reverse') : t('planner.swap')"
              @click="swapPlaces"
            >
              <Icon name="swap" />
            </button>
          </div>

          <button v-if="canAddVia" ref="addViaButton" class="add-via" type="button" @click="pickingVia = true">
            <Icon name="plus" />
            {{ t('planner.via.add') }}
          </button>
          <Teleport to="body">
            <StationPicker v-if="pickingVia" :title="t('planner.via.pick')" :current="null" stops-only @pick="pickVia" @close="closeViaPicker" />
          </Teleport>

          <div class="when">
            <div class="segmented" role="radiogroup" :aria-label="t('planner.timeMode')">
              <button type="button" role="radio" :aria-checked="!arriveBy" :class="{ on: !arriveBy }" @click="arriveBy = false">
                {{ t('planner.departure') }}
              </button>
              <button type="button" role="radio" :aria-checked="arriveBy" :class="{ on: arriveBy }" @click="arriveBy = true">
                {{ t('planner.arrival') }}
              </button>
            </div>
            <label class="time-field">
              <Icon name="clock" />
              <input v-model="whenInput" type="datetime-local" :aria-label="t('planner.dateTime')" />
            </label>
            <button class="now" type="button" :class="{ on: when === null }" @click="when = null">{{ t('planner.now') }}</button>
          </div>

          <button class="btn btn-primary search-btn" type="submit" :disabled="!canSearch">
            <Icon v-if="searching" name="spinner" />
            <Icon v-else :name="formMatchesResult ? 'history' : 'search'" />
            {{ formMatchesResult ? t('planner.refresh') : t('planner.search') }}
          </button>
        </form>

        <div class="results" aria-live="polite">
          <p v-if="planError" class="error">
            {{ planError }}
            <button type="button" class="link" @click="submit">{{ t('planner.retry') }}</button>
          </p>

          <div v-if="showSkeleton" class="skeleton">
            <span v-for="n in 3" :key="n" />
          </div>

          <template v-else-if="searchedAt !== null && resultPlaces">
            <div class="result-head">
              <span class="route-name">
                <span class="route-main">{{ resultPlaces.from.name }} → {{ resultPlaces.to.name }}</span>
                <span v-if="resultPlaces.via.length" class="route-via">
                  {{ t('planner.via.list', { places: viaNames(resultPlaces.via) }) }}
                </span>
              </span>
            </div>

            <p v-if="journeys.length === 0 && !planError" class="empty">{{ t('planner.empty') }}</p>

            <template v-else>
              <button v-if="canPageEarlier" class="btn page-btn" type="button" :disabled="!!paging" @click="page('earlier')">
                <Icon v-if="paging === 'earlier'" name="spinner" />
                {{ t('common.earlier') }}
              </button>

              <template v-for="r in rows" :key="`${r.journey.dep}-${r.journey.arr}-${r.journey.legs.length}`">
                <h2 v-if="r.day" class="day">{{ r.day }}</h2>
                <JourneyCard
                  :journey="r.journey"
                  :now="now"
                  :from-label="resultPlaces.from.name"
                  :to-label="resultPlaces.to.name"
                  :via="resultPlaces.via.map((v) => v.place.name)"
                  :saved="isSaved(r.journey)"
                  :pick-label="startable(r.journey) ? t('journey.start') : undefined"
                  @live="openLive"
                  @save="toggleResult(r.journey)"
                  @pick="startResult(r.journey)"
                />
              </template>

              <button v-if="canPageLater" class="btn page-btn" type="button" :disabled="!!paging" @click="page('later')">
                <Icon v-if="paging === 'later'" name="spinner" />
                {{ t('common.later') }}
              </button>
            </template>
          </template>

          <template v-else-if="!searching && !planError && recentSearches.length">
            <h2 class="day">{{ t('planner.recentSearches') }}</h2>
            <ul class="recent">
              <li v-for="s in recentSearches" :key="searchKey(s)">
                <button type="button" class="recent-main" @click="repeatSearch(s)">
                  <span class="recent-icon"><Icon name="history" /></span>
                  <span class="recent-text">
                    <span class="recent-place" :class="{ mine: s.from.mine }">{{ s.from.name }}</span>
                    <span v-if="s.via?.length" class="recent-via">{{ t('planner.via.list', { places: viaNames(s.via) }) }}</span>
                    <span class="recent-place to">{{ s.to.name }}</span>
                  </span>
                </button>
                <button
                  type="button"
                  class="recent-remove"
                  :aria-label="t('planner.removeSearch', { from: s.from.name, to: s.to.name })"
                  @click="forgetSearch(s)"
                >
                  <Icon name="close" />
                </button>
              </li>
            </ul>
          </template>

          <div v-else-if="!searching && !planError" class="intro">
            <span class="intro-icon"><Icon name="route" /></span>
            <i18n-t keypath="planner.intro" tag="p" scope="global">
              <template #live>
                <b>{{ t('planner.introLive') }}</b>
              </template>
            </i18n-t>
          </div>
        </div>
      </div>

      <section v-else id="planner-panel-saved" class="saved" role="tabpanel" aria-labelledby="planner-tab-saved">
        <template v-for="s in savedRows" :key="s.key">
          <p class="saved-route">
            <span class="saved-place">{{ s.fromLabel }} → {{ s.toLabel }}</span>
            <span v-if="s.day" class="saved-day">{{ s.day }}</span>
          </p>
          <JourneyCard
            :journey="s.journey"
            :now="now"
            :from-label="s.fromLabel"
            :to-label="s.toLabel"
            :via="s.via"
            saved
            :pick-label="startable(s.journey) ? t('journey.start') : undefined"
            @live="openLive"
            @save="toggleSaved(s.journey, s)"
            @pick="start(s.journey, s)"
          />
        </template>

        <div v-if="!savedRows.length" class="intro saved-empty">
          <span class="intro-icon"><Icon name="bookmark" /></span>
          <div class="saved-empty-text">
            <i18n-t keypath="planner.saved.empty" tag="p" scope="global">
              <template #action>
                <b>{{ t('journey.save') }}</b>
              </template>
            </i18n-t>
            <button type="button" class="link" @click="selectTab('search')">
              <Icon name="search" />
              {{ t('planner.saved.toSearch') }}
            </button>
          </div>
        </div>
      </section>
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
  padding: calc(var(--safe-top) + 12px) calc(var(--safe-right) + 12px) 24px calc(var(--safe-left) + 12px);
}

h1 {
  margin: 6px 4px 12px;
  font-size: 26px;
  font-weight: 900;
  letter-spacing: -0.01em;
}

/* ---- search | saved ---- */
.tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 12px;
  padding: 4px;
  border-radius: var(--radius);
  border: 2px solid var(--line);
  border-bottom-width: 4px;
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
  font-weight: 800;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  white-space: nowrap;
}

.tab svg {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}

/* "Zapamiętane" with a count on a small phone */
.tab-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tab:hover {
  background: var(--surface-soft);
}

.tab.active {
  background: var(--blue-soft);
  color: var(--blue-dark);
}

/* a filled bookmark, like on a saved connection */
.tab.active .bookmark {
  fill: currentColor;
}

.tab:focus-visible {
  outline: 3px solid var(--blue-soft);
  outline-offset: 1px;
}

.tab-count {
  display: inline-grid;
  flex-shrink: 0;
  place-items: center;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  border-radius: 11px;
  background: var(--surface-soft);
  color: var(--ink-soft);
  font-size: 12px;
  letter-spacing: 0;
}

.tab.active .tab-count {
  background: var(--blue);
  color: #fff;
}

/* ---- search form ---- */
.form {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 4px 14px 14px;
  border-radius: var(--radius-lg);
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
}

.places {
  display: grid;
  grid-template-columns: 1fr 48px;
  align-items: center;
  gap: 12px;
}

/* start, via stops and destination, joined by a dotted line through the markers */
.stations {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.stations::before {
  content: '';
  position: absolute;
  left: 14.5px;
  top: 41px;
  bottom: 41px;
  border-left: 3px dotted var(--line-dark);
}

.station-row {
  display: flex;
  align-items: stretch;
  gap: 12px;
  min-width: 0;
}

.station-row + .station-row .row-main {
  border-top: 2px solid var(--line);
}

.marker {
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 32px;
  flex-shrink: 0;
}

.row-main {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
}

.row-main > .station {
  flex: 1;
}

.m-start {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 4px solid var(--ink-soft);
  background: var(--surface);
}

.m-via {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 3px solid var(--ink-soft);
  background: var(--surface);
}

.m-end {
  display: grid;
  color: var(--red);
}

.m-end svg {
  width: 24px;
  height: 24px;
}

/* minimum stay: a compact chip over a native select, so phones show their own picker */
.stay {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 7px;
  flex-shrink: 0;
  border-radius: 10px;
  background: var(--surface-soft);
  color: var(--ink-soft);
  font-size: 13px;
  font-weight: 800;
  white-space: nowrap;
}

.stay.set {
  background: var(--blue-soft);
  color: var(--blue-dark);
}

.stay:focus-within {
  outline: 2px solid var(--blue);
  outline-offset: 1px;
}

.stay svg {
  width: 18px;
  height: 18px;
}

.stay select {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
  /* below 16px iOS zooms into the page */
  font-size: 16px;
}

.remove-via {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border: 0;
  border-radius: 10px;
  background: var(--surface-soft);
  color: var(--ink-soft);
}

.remove-via svg {
  width: 16px;
  height: 16px;
}

.add-via {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  min-height: 36px;
  margin: -8px 0 -2px 34px;
  padding: 0 10px;
  border: 0;
  border-radius: 10px;
  background: none;
  font-size: 14px;
  font-weight: 800;
  color: var(--blue-dark);
}

.add-via:hover {
  background: var(--blue-soft);
}

.add-via:focus-visible {
  outline: 3px solid var(--blue-soft);
  outline-offset: 0;
  background: var(--blue-soft);
}

.add-via svg {
  width: 18px;
  height: 18px;
}

.swap {
  width: 48px;
  height: 48px;
}

.swap svg {
  width: 22px;
  height: 22px;
}

.when {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.segmented {
  display: flex;
  padding: 3px;
  border-radius: 14px;
  background: var(--surface-soft);
  border: 2px solid var(--line);
}

.segmented button {
  min-height: 36px;
  padding: 0 12px;
  border: 0;
  border-radius: 10px;
  background: none;
  font-size: 14px;
  font-weight: 800;
  color: var(--ink-soft);
}

.segmented button.on {
  background: var(--surface);
  color: var(--blue-dark);
  box-shadow: 0 1px 0 2px var(--line);
}

.time-field {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 190px;
  min-height: 46px;
  padding: 0 10px;
  border-radius: 14px;
  border: 2px solid var(--line);
  background: var(--surface);
}

.time-field:focus-within {
  border-color: var(--blue);
}

.time-field svg {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

.time-field input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  font-size: 15px;
  font-weight: 800;
}

.now {
  min-height: 46px;
  padding: 0 14px;
  border-radius: 14px;
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
  font-size: 14px;
  font-weight: 800;
  color: var(--ink-soft);
}

.now.on {
  background: var(--blue-soft);
  border-color: color-mix(in srgb, var(--blue) 45%, transparent);
  color: var(--blue-dark);
}

.search-btn {
  width: 100%;
}

.search-btn svg {
  width: 20px;
  height: 20px;
}

.search-btn:disabled {
  filter: grayscale(0.6) opacity(0.6);
  cursor: default;
  transform: none;
}

/* ---- saved connections ---- */
.saved {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.saved-route {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 6px 4px 0;
  min-width: 0;
  font-size: 14px;
  font-weight: 800;
  color: var(--ink-soft);
}

.saved-place {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.saved-day {
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-mute);
}

.saved-empty .intro-icon {
  background: var(--blue-soft);
  color: var(--blue-dark);
}

.intro.saved-empty b {
  color: var(--blue-dark);
}

.saved-empty-text {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

.saved-empty-text .link {
  margin-left: -6px;
}

/* ---- results ---- */
.results {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 16px;
}

.result-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 4px;
}

.route-name {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.route-main,
.route-via {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.route-main {
  font-size: 15px;
  font-weight: 800;
  color: var(--ink-soft);
}

.route-via {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-mute);
}

.link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  padding: 4px 6px;
  border: 0;
  border-radius: 8px;
  background: none;
  font-size: 13px;
  font-weight: 800;
  color: var(--blue-dark);
}

.link svg {
  width: 16px;
  height: 16px;
}

.link:hover {
  background: var(--blue-soft);
}

.day {
  margin: 10px 4px 0;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-mute);
}

.page-btn {
  min-height: 42px;
  font-size: 13px;
}

.page-btn svg {
  width: 18px;
  height: 18px;
}

.error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  margin: 0;
  padding: 12px 14px;
  border-radius: var(--radius);
  background: var(--red-soft);
  font-weight: 700;
  color: var(--red-dark);
}

.error .link {
  color: var(--red-dark);
}

.empty {
  margin: 8px 4px;
  font-weight: 700;
  color: var(--ink-soft);
}

.intro {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 8px 6px;
  color: var(--ink-soft);
  font-weight: 700;
  line-height: 1.4;
}

.intro p {
  margin: 0;
}

.intro b {
  color: var(--green-dark);
}

.intro-icon {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  flex-shrink: 0;
  border-radius: 16px;
  background: var(--green-soft);
  color: var(--green-dark);
}

.intro-icon svg {
  width: 26px;
  height: 26px;
}

.recent {
  margin: 0;
  padding: 0;
  list-style: none;
  border-radius: var(--radius-lg);
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
  overflow: hidden;
}

.recent li {
  display: flex;
  align-items: center;
}

.recent li + li {
  border-top: 2px solid var(--line);
}

.recent-main {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 1;
  min-width: 0;
  padding: 12px 4px 12px 14px;
  border: 0;
  background: none;
  text-align: left;
}

.recent-main:hover,
.recent-main:focus-visible {
  background: var(--surface-soft);
  outline: none;
}

.recent-icon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 12px;
  background: var(--surface-soft);
  color: var(--ink-soft);
}

.recent-icon svg {
  width: 19px;
  height: 19px;
}

.recent-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.recent-place {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 16px;
  font-weight: 800;
}

.recent-via {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-mute);
}

.recent-place.mine {
  color: var(--blue-dark);
}

.recent-place.to::before {
  content: '→ ';
  color: var(--ink-mute);
}

.recent-remove {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-right: 6px;
  flex-shrink: 0;
  border: 0;
  border-radius: 12px;
  background: none;
  color: var(--ink-mute);
}

.recent-remove:hover {
  background: var(--surface-soft);
  color: var(--ink-soft);
}

.recent-remove svg {
  width: 16px;
  height: 16px;
}

.skeleton {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.skeleton span {
  height: 118px;
  border-radius: var(--radius-lg);
  background: linear-gradient(90deg, var(--surface), var(--line), var(--surface));
  background-size: 200% 100%;
  animation: shimmer 1.2s linear infinite;
}

@keyframes shimmer {
  to {
    background-position: -200% 0;
  }
}

@media (min-width: 768px) {
  .inner {
    padding-top: 24px;
  }
}
</style>
