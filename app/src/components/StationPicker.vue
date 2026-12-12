<script setup lang="ts">
import type { PlaceMatch } from '@shared/types'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { userPosition } from '@/composables/useGeolocation'
import { clearRecentPlaces, recentPlaces, type PlannerPlace } from '@/composables/usePlanner'
import { modeLabel } from '@/i18n'
import { geocode } from '@/lib/api'
import { onBack } from '@/lib/back'
import { matchRecents } from '@/lib/recents'
import { MODE_STYLE } from '@/lib/theme'
import Icon from './Icon.vue'

/** Full-screen dialog to pick a station or address (a centered panel on wide screens). */
const props = defineProps<{
  title: string
  /** the place picked so far, left out of the history */
  current: PlannerPlace | null
  /** offers "Mein Standort" */
  allowMine?: boolean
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
const recents = computed(() => recentPlaces.value.filter((r) => r.id !== props.current?.id))
/** recent stations that fit the typed text, listed above the search results */
const recentMatches = computed(() => (searching.value ? matchRecents(recents.value, query.value).slice(0, 3) : []))
const otherResults = computed(() => results.value.filter((r) => !recentMatches.value.some((m) => m.id === r.id)))
const empty = computed(
  () => !loading.value && searched.value === query.value && results.value.length === 0 && recentMatches.value.length === 0,
)

function pick(p: PlannerPlace) {
  // keep only what the search needs (it is stored)
  emit('pick', { id: p.id, name: p.name, type: p.type, lat: p.lat, lon: p.lon, area: p.area, mine: p.mine })
}

function pickMine() {
  const pos = userPosition.value
  pick({ id: 'mine', name: t('common.myLocation'), type: 'PLACE', lat: pos?.lat ?? 0, lon: pos?.lon ?? 0, area: null, mine: true })
}

function pickFirst() {
  const first = recentMatches.value[0] ?? results.value[0]
  if (first) pick(first)
}

function clearText() {
  text.value = ''
  input.value?.focus()
}

const close = () => emit('close')
const releaseBack = onBack(close)

onMounted(() => void nextTick(() => input.value?.focus()))

onBeforeUnmount(() => {
  releaseBack()
  clearTimeout(debounce)
  controller?.abort()
})
</script>

<template>
  <div class="backdrop" @click.self="close" @keydown.esc="close">
    <section class="dialog" role="dialog" aria-modal="true" aria-labelledby="picker-title">
      <header>
        <button class="close" type="button" :aria-label="t('common.close')" @click="close"><Icon name="close" /></button>
        <h2 id="picker-title">{{ title }}</h2>
      </header>

      <div class="search">
        <Icon name="pin" class="lead" />
        <input
          ref="input"
          v-model="text"
          type="search"
          :placeholder="t('planner.placeSearch')"
          :aria-label="t('planner.placeSearch')"
          autocomplete="off"
          autocorrect="off"
          spellcheck="false"
          enterkeyhint="search"
          @keydown.enter.prevent="pickFirst"
        />
        <Icon v-if="loading" name="spinner" class="trail" />
        <button v-else-if="text" class="clear" type="button" :aria-label="t('planner.clearField', { field: t('planner.placeSearch') })" @click="clearText">
          <Icon name="close" />
        </button>
      </div>

      <div class="list" role="listbox">
        <template v-if="!searching">
          <button v-if="allowMine" class="row" type="button" @click="pickMine">
            <span class="place-icon mine"><Icon name="locate" /></span>
            <span class="row-text"><span class="row-title">{{ t('common.myLocation') }}</span></span>
          </button>
          <template v-if="recents.length">
            <div class="section">
              <h3>{{ t('planner.history') }}</h3>
              <button class="section-action" type="button" :aria-label="t('planner.clearHistory')" :title="t('planner.clearHistory')" @click="clearRecentPlaces">
                <Icon name="trash" />
              </button>
            </div>
            <button v-for="p in recents" :key="p.id" class="row" type="button" @click="pick(p)">
              <span class="place-icon"><Icon name="history" /></span>
              <span class="row-text">
                <span class="row-title">{{ p.name }}</span>
                <span v-if="p.area" class="row-sub">{{ p.area }}</span>
              </span>
            </button>
          </template>
        </template>

        <template v-else>
          <button v-for="p in recentMatches" :key="`recent-${p.id}`" class="row" type="button" @click="pick(p)">
            <span class="place-icon"><Icon name="history" /></span>
            <span class="row-text">
              <span class="row-title">{{ p.name }}</span>
              <span v-if="p.area" class="row-sub">{{ p.area }}</span>
            </span>
          </button>
          <button v-for="p in otherResults" :key="p.id" class="row" type="button" @click="pick(p)">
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
  font-weight: 900;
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
  border: 2px solid var(--line);
  border-bottom-width: 4px;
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
  font-weight: 800;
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
  border-top: 2px solid var(--line);
  background: var(--surface);
}

.section {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 48px;
  padding: 0 calc(var(--safe-right) + 8px) 0 calc(var(--safe-left) + 18px);
  background: var(--surface-soft);
  border-bottom: 2px solid var(--line);
}

h3 {
  margin: 0;
  font-size: 12px;
  font-weight: 800;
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
  border-bottom: 2px solid var(--line);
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
  font-weight: 700;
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
    border: 2px solid var(--line);
    box-shadow: var(--shadow-float);
    animation: pop-in 140ms ease-out;
  }

  header {
    padding: 12px 16px 4px 10px;
  }

  .search {
    margin: 8px 16px 14px;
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
