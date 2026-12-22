<script setup lang="ts">
import { ALL_MODE_GROUPS, REGIONAL_MODE_GROUPS } from '@shared/modes'
import { savedKey } from '@shared/saved'
import type { Journey } from '@shared/types'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import ActionSheet from '@/components/ActionSheet.vue'
import Icon from '@/components/Icon.vue'
import JourneyBanner from '@/components/JourneyBanner.vue'
import JourneyCard from '@/components/JourneyCard.vue'
import StationInput from '@/components/StationInput.vue'
import StationPicker from '@/components/StationPicker.vue'
import PlannerOptionsSheet, { type PlannerSettings } from '@/components/PlannerOptionsSheet.vue'
import WhenSheet from '@/components/WhenSheet.vue'
import {
  addVia,
  allModes,
  arriveBy,
  canAddVia,
  canPageEarlier,
  canPageLater,
  defaultOptions,
  forgetSearch,
  formMatchesResult,
  fromPlace,
  journeys,
  modes,
  options,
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
import { checkin, endCheckin } from '@/composables/useCheckin'
import { activeJourney, followJourney, followJourneyWithCheckin, journeyPos } from '@/composables/useJourney'
import {
  dropExpiredSaved,
  forgetSavedSearch,
  isSaved,
  isSearchSaved,
  refreshSaved,
  savedJourneys,
  savedSearches,
  syncSaved,
  toggleSaved,
  toggleSavedSearch,
  type SavedLabels,
  type SavedSearch,
  type SearchRoute,
} from '@/composables/useSavedJourneys'
import { toast } from '@/composables/useToast'
import { following } from '@/composables/useTrip'
import { modeLabel } from '@/i18n'
import { formatDay, formatDuration, formatTime, sameDay, serverNow } from '@/lib/clock'
import { checkinOutside, startMode } from '@shared/journey'

/**
 * The journey tab while you are on no journey (else it opens the journey, `JourneyView`): connection search
 * from A to B, like a railway app, and the connections and searches the user saved. The journey you are on
 * shows on top.
 */
const { t } = useI18n()
const router = useRouter()
const pageEl = ref<HTMLElement>()
const now = ref(serverNow())
const nowTimer = setInterval(() => {
  now.value = serverNow()
  dropExpiredSaved(now.value)
}, 15_000)
dropExpiredSaved(now.value)
onBeforeUnmount(() => clearInterval(nowTimer))

/* ---- time ---- */

const whenOpen = ref(false)
const whenButton = ref<HTMLButtonElement>()

const whenLabel = computed(() => {
  const mode = arriveBy.value ? t('planner.arrival') : t('planner.departure')
  const at = when.value === null ? t('planner.now') : t('planner.whenAt', { day: formatDay(when.value, now.value), time: formatTime(when.value) })
  return t('planner.whenSummary', { mode, at })
})

function applyWhen(v: { arriveBy: boolean; when: number | null }) {
  arriveBy.value = v.arriveBy
  when.value = v.when
  closeWhen()
}

function closeWhen() {
  whenOpen.value = false
  whenButton.value?.focus()
}

/* ---- search options: vehicles, bicycle ---- */

const optionsOpen = ref(false)
const optionsButton = ref<HTMLButtonElement>()

const sameModes = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((m) => b.includes(m))

/**
 * "Alle", "Nur Regionalverkehr", the few left out ("ohne Bus, Fernbus") or else the ones chosen;
 * then the options that differ from the defaults ("max. 1 Umstieg · mit Fahrrad").
 */
const optionsLabel = computed(() => {
  let list: string
  if (allModes.value) list = t('planner.modes.all')
  else if (sameModes(modes.value, REGIONAL_MODE_GROUPS)) list = t('planner.modes.regionalOnly')
  else {
    const left = ALL_MODE_GROUPS.filter((m) => !modes.value.includes(m))
    list = left.length <= 3 && left.length < modes.value.length
      ? t('planner.modes.without', { modes: left.map(modeLabel).join(', ') })
      : modes.value.map(modeLabel).join(', ')
  }
  const o = options.value
  const parts = [t('planner.modes.summary', { modes: list })]
  if (o.maxTransfers === 0) parts.push(t('planner.options.summary.direct'))
  else if (o.maxTransfers !== null) parts.push(t('planner.options.summary.maxTransfers', { n: o.maxTransfers }, o.maxTransfers))
  if (o.transferTime) parts.push(t('planner.options.summary.transferTime', { n: o.transferTime }))
  if (o.bikes) parts.push(t('planner.options.summary.bikes'))
  return parts.join(' · ')
})

function applyOptions(s: PlannerSettings) {
  modes.value = s.modes
  options.value = s.options
  closeOptions()
}

function closeOptions() {
  optionsOpen.value = false
  optionsButton.value?.focus()
}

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

/** "Mein Standort" in the current language, also when saved on a device in another one. */
const placeName = (p: { name: string; mine?: boolean }) => (p.mine ? t('common.myLocation') : p.name)

/** A connection can be followed as the journey you are on while it is not over (and has a ride). */
const startable = (j: Journey) => j.legs.some((l) => l.kind === 'transit') && Math.max(j.arr, j.scheduledArr) > now.value

/** a connection to start, waiting for the answer whether it may replace the journey you are on */
const replacing = shallowRef<{ journey: Journey; labels: SavedLabels } | null>(null)
const replaceOpen = ref(false)

/** Starts a connection as the journey you are on; asks first while another one is still on its way. */
function start(j: Journey, labels: SavedLabels) {
  const mode = startMode(activeJourney.value, journeyPos.value, savedKey(j))
  if (mode === 'open') void router.push({ name: 'journey' })
  else if (mode === 'start') begin(j, labels)
  else {
    replacing.value = { journey: j, labels }
    replaceOpen.value = true
  }
}

/** Starts a connection; checked in to a vehicle it does not take, asks first what becomes of the check-in. */
function begin(j: Journey, labels: SavedLabels) {
  const c = checkin.value
  if (c && checkinOutside(j, c.tripId, serverNow())) {
    withCheckin.value = { journey: j, labels, line: c.line }
    withCheckinOpen.value = true
  } else follow(j, labels)
}

function follow(j: Journey, labels: SavedLabels) {
  if (followJourney(j, labels)) void router.push({ name: 'journey' })
}

function confirmReplace() {
  const r = replacing.value
  replaceOpen.value = false
  if (r) begin(r.journey, r.labels)
}

/* ---- starting while checked in to a vehicle the connection does not take ---- */

/** a connection to start, waiting for the answer: check out, or build the vehicle in */
const withCheckin = shallowRef<{ journey: Journey; labels: SavedLabels; line: string } | null>(null)
const withCheckinOpen = ref(false)
/** building the vehicle in: loads its live data (and maybe the way on), can be cancelled */
let buildingIn: AbortController | null = null
const buildInBusy = ref(false)

function closeWithCheckin() {
  buildingIn?.abort()
  buildingIn = null
  buildInBusy.value = false
  withCheckinOpen.value = false
}
onBeforeUnmount(() => buildingIn?.abort())

function checkOutAndStart() {
  const r = withCheckin.value
  closeWithCheckin()
  if (!r) return
  void endCheckin('user')
  follow(r.journey, r.labels)
}

async function buildInAndStart() {
  const r = withCheckin.value
  if (!r || buildingIn) return
  const ctl = (buildingIn = new AbortController())
  buildInBusy.value = true
  const ok = await followJourneyWithCheckin(r.journey, r.labels, ctl.signal)
  if (ctl.signal.aborted) return
  buildingIn = null
  buildInBusy.value = false
  withCheckinOpen.value = false
  if (ok) void router.push({ name: 'journey' })
  else toast(t('current.followFailed'))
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

const savedCount = computed(() => savedJourneys.value.length + savedSearches.value.length)

/* ---- saved searches ---- */

/** The search the form holds, once it has been searched: it can be saved next to "Aktualisieren". */
const formRoute = computed<SearchRoute | null>(() =>
  formMatchesResult.value && fromPlace.value && toPlace.value ? { from: fromPlace.value, to: toPlace.value, via: viaStops.value } : null,
)
const searchSaved = computed(() => !!formRoute.value && isSearchSaved(formRoute.value))

function toggleSearch() {
  const route = formRoute.value
  if (route && toggleSavedSearch(route)) toast(t('planner.searchSaved', { tab: t('planner.tabs.saved') }))
}

/** Runs a saved search in the search tab. */
function runSavedSearch(s: SavedSearch) {
  plannerTab.value = 'search'
  repeatSearch(s)
  pageEl.value?.scrollTo({ top: 0 })
}

const showSkeleton = computed(() => searching.value && journeys.value.length === 0)
</script>

<template>
  <section ref="pageEl" class="page" :aria-label="t('planner.title')">
    <div class="inner">
      <h1>{{ t('planner.title') }}</h1>

      <JourneyBanner />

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
          <span v-if="savedCount" class="tab-count">{{ savedCount }}</span>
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

          <button ref="whenButton" class="when" type="button" :aria-label="`${t('planner.dateTime')}: ${whenLabel}`" @click="whenOpen = true">
            <Icon name="clock" />
            <span class="when-text">{{ whenLabel }}</span>
            <Icon name="chevron" class="when-chev" />
          </button>
          <WhenSheet :open="whenOpen" :arrive-by="arriveBy" :when="when" @apply="applyWhen" @close="closeWhen" />

          <button
            ref="optionsButton"
            class="when"
            :class="{ filtered: !allModes || !defaultOptions }"
            type="button"
            :aria-label="`${t('planner.options.title')}: ${optionsLabel}`"
            @click="optionsOpen = true"
          >
            <Icon name="settings" />
            <span class="when-text">{{ optionsLabel }}</span>
            <Icon name="chevron" class="when-chev" />
          </button>
          <PlannerOptionsSheet :open="optionsOpen" :modes="modes" :options="options" @apply="applyOptions" @close="closeOptions" />

          <div class="search-row">
            <button class="btn btn-primary search-btn" type="submit" :disabled="!canSearch">
              <Icon v-if="searching" name="spinner" />
              <Icon v-else :name="formMatchesResult ? 'history' : 'search'" />
              {{ formMatchesResult ? t('planner.refresh') : t('planner.search') }}
            </button>
            <button
              v-if="formRoute"
              class="icon-btn save-search"
              :class="{ on: searchSaved }"
              type="button"
              :aria-pressed="searchSaved"
              :aria-label="searchSaved ? t('planner.unsaveSearch') : t('planner.saveSearch')"
              :title="searchSaved ? t('planner.unsaveSearch') : t('planner.saveSearch')"
              @click="toggleSearch"
            >
              <Icon name="bookmark" />
            </button>
          </div>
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
        <template v-if="savedSearches.length">
          <h2 class="day saved-heading">{{ t('planner.saved.searches') }}</h2>
          <ul class="recent">
            <li v-for="s in savedSearches" :key="s.key">
              <button type="button" class="recent-main" @click="runSavedSearch(s)">
                <span class="recent-icon saved-icon"><Icon name="search" /></span>
                <span class="recent-text">
                  <span class="recent-place" :class="{ mine: s.from.mine }">{{ placeName(s.from) }}</span>
                  <span v-if="s.via.length" class="recent-via">{{ t('planner.via.list', { places: viaNames(s.via) }) }}</span>
                  <span class="recent-place to" :class="{ mine: s.to.mine }">{{ placeName(s.to) }}</span>
                </span>
              </button>
              <button
                type="button"
                class="recent-remove"
                :aria-label="t('planner.saved.removeSearch', { from: placeName(s.from), to: placeName(s.to) })"
                @click="forgetSavedSearch(s)"
              >
                <Icon name="close" />
              </button>
            </li>
          </ul>
        </template>

        <h2 v-if="savedRows.length" class="day saved-heading">{{ t('planner.saved.journeys') }}</h2>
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

        <div v-if="!savedCount" class="intro saved-empty">
          <span class="intro-icon"><Icon name="bookmark" /></span>
          <div class="saved-empty-text">
            <i18n-t keypath="planner.saved.empty" tag="p" scope="global">
              <template #refresh>
                <b>{{ t('planner.refresh') }}</b>
              </template>
              <template #action>
                <b><Icon name="bookmark" class="inline-icon" /> {{ t('journey.save') }}</b>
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

    <ActionSheet :open="replaceOpen" :title="t('current.replace.title')" @close="replaceOpen = false">
      <p class="sheet-hint">
        <template v-if="replacing">
          <b>{{ replacing.labels.fromLabel }} → {{ replacing.labels.toLabel }}</b><br />
        </template>
        {{ t('current.replace.text', { place: activeJourney?.toLabel ?? '' }) }}
      </p>
      <div class="sheet-actions">
        <button class="btn" type="button" @click="replaceOpen = false">{{ t('common.cancel') }}</button>
        <button class="btn btn-primary" type="button" @click="confirmReplace">{{ t('current.replace.confirm') }}</button>
      </div>
    </ActionSheet>

    <ActionSheet :open="withCheckinOpen" :title="t('current.withCheckin.title', { line: withCheckin?.line ?? '' })" @close="closeWithCheckin">
      <p v-if="withCheckin" class="sheet-hint">
        <b>{{ withCheckin.labels.fromLabel }} → {{ withCheckin.labels.toLabel }}</b><br />
        {{ t('current.withCheckin.text', { line: withCheckin.line }) }}
      </p>
      <div class="sheet-actions">
        <button class="btn" type="button" :disabled="buildInBusy" @click="checkOutAndStart">{{ t('current.withCheckin.checkOut') }}</button>
        <button class="btn btn-primary" type="button" :disabled="buildInBusy" @click="buildInAndStart">
          <Icon v-if="buildInBusy" name="spinner" />
          {{ t('current.withCheckin.buildIn') }}
        </button>
      </div>
    </ActionSheet>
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
  font-weight: 700;
  letter-spacing: -0.01em;
}

/* ---- search | saved ---- */
.tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 12px;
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
  background: var(--surface-soft);
  color: var(--ink);
}

/* a filled bookmark, like on a saved connection */
.tab.active .bookmark {
  fill: currentColor;
}

.tab:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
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
  background: var(--ink);
  color: var(--on-ink);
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
  border: 1px solid var(--line);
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
  border-top: 1px solid var(--line);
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
  font-weight: 600;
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

/* flush with the markers and the date/time button: same edge, border and padding as .when,
   so the plus lines up with its clock and the label with its text */
.add-via {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 8px;
  min-height: 36px;
  margin: -8px 0 -2px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: none;
  font-size: 14px;
  font-weight: 600;
  color: var(--blue-dark);
}

.add-via:hover {
  background: var(--blue-soft);
}

.add-via:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: 0;
  background: var(--blue-soft);
}

.add-via svg {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

/* "Suche merken" next to "Aktualisieren" looks just like the swap button */
.swap,
.save-search {
  width: 48px;
  height: 48px;
  flex-shrink: 0;
}

.swap svg,
.save-search svg {
  width: 22px;
  height: 22px;
}

.when {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 46px;
  padding: 0 12px;
  border-radius: 14px;
  border: 1px solid var(--line);
  background: var(--surface);
  text-align: left;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

.when:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: 2px;
}

.when svg {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

.when-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.when.filtered > svg:first-child {
  color: var(--blue);
}

.when .when-chev {
  width: 16px;
  height: 16px;
}

.search-row {
  display: flex;
  gap: 8px;
}

.search-btn {
  flex: 1;
  min-width: 0;
}

/* a saved search: the bookmark filled, like the "Gemerkt" tab */
.save-search.on svg {
  fill: currentColor;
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
  font-weight: 600;
  color: var(--ink-soft);
}

.saved-place {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.saved-heading {
  margin-bottom: 2px;
}

/* a second list below the saved searches */
.recent + .saved-heading {
  margin-top: 18px;
}

.recent-icon.saved-icon {
  background: var(--blue-soft);
  color: var(--blue-dark);
}

.saved-day {
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 500;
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
  font-weight: 600;
  color: var(--ink-soft);
}

.route-via {
  font-size: 13px;
  font-weight: 500;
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
  font-weight: 600;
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
  font-weight: 600;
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
  font-weight: 500;
  color: var(--red-dark);
}

.error .link {
  color: var(--red-dark);
}

.empty {
  margin: 8px 4px;
  font-weight: 500;
  color: var(--ink-soft);
}

.intro {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 8px 6px;
  color: var(--ink-soft);
  font-weight: 500;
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
  border: 1px solid var(--line);
  background: var(--surface);
  overflow: hidden;
}

.recent li {
  display: flex;
  align-items: center;
}

.recent li + li {
  border-top: 1px solid var(--line);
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
  font-weight: 600;
}

.recent-via {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 500;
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

/* ---- replacing the journey you are on, what becomes of a check-in ---- */
.sheet-hint {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.45;
  color: var(--ink-soft);
}

.sheet-hint b {
  color: var(--ink);
  font-weight: 600;
}

.sheet-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.sheet-actions .btn {
  flex: 1 1 140px;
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

/* the bookmark button of a connection has no text: show what to look for */
.inline-icon {
  width: 1.1em;
  height: 1.1em;
  vertical-align: -0.2em;
}
</style>
