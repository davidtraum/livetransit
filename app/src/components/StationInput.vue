<script setup lang="ts">
import type { PlaceMatch } from '@shared/types'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { userPosition } from '@/composables/useGeolocation'
import { recentPlaces, type PlannerPlace } from '@/composables/usePlanner'
import { modeLabel } from '@/i18n'
import { geocode } from '@/lib/api'
import { matchRecents } from '@/lib/recents'
import { MODE_STYLE } from '@/lib/theme'
import Icon from './Icon.vue'

/** Station field of the connection search: type a name, pick a stop (or a place). */
const props = defineProps<{
  label: string
  /** offers "Mein Standort" */
  allowMine?: boolean
}>()
const model = defineModel<PlannerPlace | null>({ required: true })
const { t } = useI18n()

const input = ref<HTMLInputElement>()
const text = ref(model.value?.name ?? '')
const focused = ref(false)
const results = ref<PlaceMatch[]>([])
const loading = ref(false)
const searched = ref('')

let debounce: ReturnType<typeof setTimeout> | undefined
let controller: AbortController | null = null

// typing replaces the shown name; anything else shows the picked place
const typing = computed(() => focused.value && text.value.trim() !== (model.value?.name ?? ''))
const query = computed(() => (typing.value ? text.value.trim() : ''))

watch(model, (p) => {
  if (!focused.value) text.value = p?.name ?? ''
})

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

const recents = computed(() => recentPlaces.value.filter((r) => r.id !== model.value?.id))
/** recent stations that fit the typed text, listed above the search results */
const recentMatches = computed(() => (query.value.length >= 2 ? matchRecents(recents.value, query.value).slice(0, 3) : []))
const otherResults = computed(() => results.value.filter((r) => !recentMatches.value.some((m) => m.id === r.id)))
const showSuggestions = computed(() => focused.value && !query.value && (props.allowMine || recents.value.length > 0))
const showResults = computed(
  () => focused.value && query.value.length >= 2 && (recentMatches.value.length > 0 || results.value.length > 0 || empty.value),
)
const empty = computed(
  () => !loading.value && searched.value === query.value && results.value.length === 0 && recentMatches.value.length === 0,
)

function pick(p: PlannerPlace) {
  // keep only what the search needs (it is stored)
  model.value = { id: p.id, name: p.name, type: p.type, lat: p.lat, lon: p.lon, area: p.area, mine: p.mine }
  text.value = p.name
  focused.value = false
  input.value?.blur()
}

function pickMine() {
  const pos = userPosition.value
  pick({ id: 'mine', name: t('common.myLocation'), type: 'PLACE', lat: pos?.lat ?? 0, lon: pos?.lon ?? 0, area: null, mine: true })
}

function pickFirst() {
  const first = recentMatches.value[0] ?? results.value[0]
  if (first) pick(first)
}

function onFocus() {
  focused.value = true
  // select the current name so typing replaces it
  requestAnimationFrame(() => input.value?.select())
}

function onBlur() {
  // let clicks on the list land first
  setTimeout(() => {
    focused.value = false
    text.value = model.value?.name ?? ''
  }, 150)
}

function clear() {
  model.value = null
  text.value = ''
  input.value?.focus()
}

function close() {
  input.value?.blur()
}

onBeforeUnmount(() => {
  clearTimeout(debounce)
  controller?.abort()
})
</script>

<template>
  <div class="station" :class="{ focused }">
    <input
      ref="input"
      v-model="text"
      type="search"
      :placeholder="label"
      :aria-label="label"
      autocomplete="off"
      autocorrect="off"
      spellcheck="false"
      enterkeyhint="search"
      :class="{ mine: model?.mine && !typing }"
      @focus="onFocus"
      @blur="onBlur"
      @keydown.esc="close"
      @keydown.enter.prevent="pickFirst"
    />
    <Icon v-if="loading" name="spinner" class="trail" />
    <button v-else-if="text" class="clear" type="button" :aria-label="t('planner.clearField', { field: label })" @mousedown.prevent @click="clear">
      <Icon name="close" />
    </button>

    <div v-if="showSuggestions || showResults" class="list" role="listbox">
      <template v-if="showSuggestions">
        <button v-if="allowMine" class="row" type="button" @mousedown.prevent @click="pickMine">
          <span class="place-icon mine"><Icon name="locate" /></span>
          <span class="row-text"><span class="row-title">{{ t('common.myLocation') }}</span></span>
        </button>
        <template v-if="recents.length">
          <h3>{{ t('planner.recentStations') }}</h3>
          <button v-for="p in recents" :key="p.id" class="row" type="button" @mousedown.prevent @click="pick(p)">
            <span class="place-icon"><Icon name="history" /></span>
            <span class="row-text">
              <span class="row-title">{{ p.name }}</span>
              <span v-if="p.area" class="row-sub">{{ p.area }}</span>
            </span>
          </button>
        </template>
      </template>

      <template v-else>
        <button v-for="p in recentMatches" :key="`recent-${p.id}`" class="row" type="button" @mousedown.prevent @click="pick(p)">
          <span class="place-icon"><Icon name="history" /></span>
          <span class="row-text">
            <span class="row-title">{{ p.name }}</span>
            <span v-if="p.area" class="row-sub">{{ p.area }}</span>
          </span>
        </button>
        <button v-for="p in otherResults" :key="p.id" class="row" type="button" @mousedown.prevent @click="pick(p)">
          <span class="place-icon" :class="{ stop: p.type === 'STOP' }">
            <Icon :name="p.type === 'STOP' ? 'stop' : 'pin'" />
          </span>
          <span class="row-text">
            <span class="row-title">{{ p.name }}</span>
            <span class="row-sub">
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
        </button>
        <p v-if="empty" class="empty">{{ t('common.nothingFound') }}</p>
      </template>
    </div>
  </div>
</template>

<style scoped>
.station {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
  height: 62px;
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
  font-weight: 800;
  text-overflow: ellipsis;
}

input.mine {
  color: var(--blue-dark);
}

input::placeholder {
  color: var(--ink-mute);
  font-weight: 700;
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
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border: 0;
  border-radius: 10px;
  background: var(--surface-soft);
  color: var(--ink-soft);
}

.clear svg {
  width: 16px;
  height: 16px;
}

/* the list hangs below the field and spans the whole form card */
.list {
  position: absolute;
  top: calc(100% + 4px);
  left: -44px;
  right: -60px;
  z-index: 20;
  max-height: min(55vh, 420px);
  overflow-y: auto;
  padding: 8px;
  border-radius: var(--radius-lg);
  border: 2px solid var(--line);
  background: var(--surface);
  box-shadow: var(--shadow-float);
  animation: pop-in 140ms ease-out;
}

h3 {
  margin: 10px 10px 4px;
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
  padding: 9px 10px;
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
  width: 36px;
  height: 36px;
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
  width: 19px;
  height: 19px;
}

.empty {
  margin: 10px 12px;
  font-weight: 700;
  color: var(--ink-soft);
}
</style>
