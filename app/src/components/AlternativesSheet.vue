<script setup lang="ts">
import type { Journey } from '@shared/types'
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  activeJourney,
  currentJourney,
  goalParam,
  journeyNow,
  journeyPos,
  journeyTrips,
  takeAlternative,
} from '@/composables/useJourney'
import { toast } from '@/composables/useToast'
import { fetchPlan } from '@/lib/api'
import { formatDuration, formatTime, serverNow } from '@/lib/clock'
import { continueWith, isRide, replanPoint, rideKey, sameWay, type ReplanPoint } from '@/lib/journey'
import ActionSheet from './ActionSheet.vue'
import Icon from './Icon.vue'
import JourneyCard from './JourneyCard.vue'

/** Other ways for the rest of the journey: from the next place you can get off (or change) to its goal. */
const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: []; live: [tripId: string] }>()
const { t } = useI18n()

/** where the alternatives start; taken when the dialog opens, so the list does not shift under your finger */
const point = shallowRef<ReplanPoint | null>(null)
const list = shallowRef<Journey[]>([])
const loading = ref(false)
const failed = ref(false)
const later = ref<string | null>(null)
const paging = ref(false)
let query: { from: string; to: string; time: number } | null = null
let controller: AbortController | null = null

const usable = (journeys: Journey[], time: number) => journeys.filter((j) => j.legs.some(isRide) && j.dep >= time - 60)

async function load() {
  controller?.abort()
  const c = (controller = new AbortController())
  list.value = []
  later.value = null
  failed.value = false
  query = null
  const j = currentJourney.value
  const pos = journeyPos.value
  point.value = j && pos ? replanPoint(j, pos, journeyTrips.value, serverNow(), activeJourney.value?.incomplete) : null
  const p = point.value
  if (!p) return
  loading.value = true
  try {
    const to = await goalParam()
    if (!to) throw new Error('no goal')
    // already at the goal: nothing to plan
    if (to === p.param) {
      point.value = null
      return
    }
    query = { from: p.param, to, time: p.time }
    const plan = await fetchPlan(query, c.signal)
    list.value = usable(plan.journeys, p.time)
    later.value = plan.later
  } catch (e) {
    if ((e as Error).name !== 'AbortError') failed.value = true
  } finally {
    if (controller === c) loading.value = false
  }
}

async function more() {
  if (!query || !later.value || paging.value) return
  paging.value = true
  try {
    const plan = await fetchPlan({ ...query, cursor: later.value })
    const seen = new Set(list.value.map((j) => `${j.dep}|${rideKey(j.legs)}`))
    list.value = [...list.value, ...usable(plan.journeys, query.time).filter((j) => !seen.has(`${j.dep}|${rideKey(j.legs)}`))]
    later.value = plan.later
  } catch {
    failed.value = true
  } finally {
    paging.value = false
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) void load()
    else controller?.abort()
  },
  { immediate: true },
)

/** The journey as it stands now; nothing to compare with while the way to the goal is missing. */
const own = computed(() => (activeJourney.value?.incomplete ? null : currentJourney.value))

function compare(alt: Journey): { cls: string; text: string; own: boolean } | null {
  const p = point.value
  const mine = own.value
  if (!p || !mine) return null
  const whole = continueWith(p, alt)
  if (sameWay(whole.legs, mine.legs)) return { cls: 'own', text: t('current.alt.current'), own: true }
  const d = whole.arr - mine.arr
  if (Math.abs(d) < 60) return { cls: 'same', text: t('current.alt.same'), own: false }
  const duration = formatDuration(Math.abs(d))
  return d < 0 ? { cls: 'earlier', text: t('current.alt.earlier', { duration }), own: false } : { cls: 'later', text: t('current.alt.later', { duration }), own: false }
}

const rows = computed(() => list.value.map((alt) => ({ alt, c: compare(alt), key: `${alt.dep}|${alt.legs.length}|${rideKey(alt.legs)}` })))

function take(alt: Journey) {
  if (!point.value) return
  takeAlternative(point.value, alt)
  toast(t('current.changed'))
  emit('close')
}

const goalName = computed(() => activeJourney.value?.goal.name ?? '')
</script>

<template>
  <ActionSheet :open="open" :title="t('current.alt.title')" @close="emit('close')">
    <p v-if="point" class="from">{{ t('current.alt.from', { place: point.name, time: formatTime(point.time) }) }}</p>

    <p v-if="!point && !loading" class="info">{{ t('current.alt.none') }}</p>
    <p v-else-if="loading" class="info"><Icon name="spinner" /> {{ t('current.alt.loading') }}</p>
    <p v-else-if="failed && !list.length" class="error">
      {{ t('current.alt.failed') }}
      <button type="button" class="link" @click="load">{{ t('planner.retry') }}</button>
    </p>
    <p v-else-if="!list.length" class="info">{{ t('current.alt.empty') }}</p>

    <div v-if="point && list.length" class="list">
      <div v-for="r in rows" :key="r.key" class="alt">
        <p v-if="r.c" class="delta" :class="r.c.cls">{{ r.c.text }}</p>
        <JourneyCard
          :journey="r.alt"
          :now="journeyNow"
          :from-label="point.name"
          :to-label="goalName"
          hide-save
          hide-live-chips
          :pick-label="r.c?.own ? undefined : t('current.alt.take')"
          @pick="take(r.alt)"
          @live="emit('live', $event)"
        />
      </div>
      <button v-if="later" class="btn more" type="button" :disabled="paging" @click="more">
        <Icon v-if="paging" name="spinner" />
        {{ t('common.later') }}
      </button>
    </div>
  </ActionSheet>
</template>

<style scoped>
.from {
  margin: -4px 0 0;
  font-size: 14px;
  font-weight: 800;
  color: var(--ink-soft);
}

.info {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0;
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-soft);
}

.info svg {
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

.link {
  padding: 4px 6px;
  border: 0;
  border-radius: 8px;
  background: none;
  font-size: 13px;
  font-weight: 800;
  color: var(--red-dark);
}

.list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.alt {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.delta {
  margin: 0 4px;
  font-size: 13px;
  font-weight: 800;
  color: var(--ink-mute);
}

.delta.earlier {
  color: var(--green-dark);
}

.delta.later {
  color: var(--orange-dark);
}

.delta.own {
  color: var(--blue-dark);
}

.more {
  min-height: 42px;
  font-size: 13px;
}

.more svg {
  width: 18px;
  height: 18px;
}
</style>
