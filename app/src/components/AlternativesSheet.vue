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
import { continueWith, isRide, replanPoint, rideKey, sameWay, type ReplanPoint } from '@shared/journey'
import ActionSheet from './ActionSheet.vue'
import Icon from './Icon.vue'
import JourneyCard from './JourneyCard.vue'

/**
 * Other ways for the rest of the journey: from the next place you can get off (or change) to its goal,
 * or, with `at`, from the change before the ride `at` (where the ride before it ends).
 */
const props = defineProps<{ open: boolean; at?: number | null }>()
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
  const from = props.at != null ? { kind: 'change' as const, leg: props.at } : pos
  point.value = j && from ? replanPoint(j, from, journeyTrips.value, serverNow(), activeJourney.value?.incomplete) : null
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

type Delta = { cls: 'earlier' | 'later' | 'late' | 'same'; label: string; text: string }

/** At the goal compared with the journey as it stands: "+14 min", in red from 5 min on (like delays). */
function delta(whole: Journey, mine: Journey): Delta {
  const d = whole.arr - mine.arr
  if (Math.abs(d) < 60) return { cls: 'same', label: t('current.alt.delta.same'), text: t('current.alt.same') }
  const duration = formatDuration(Math.abs(d))
  if (d < 0) return { cls: 'earlier', label: t('current.alt.delta.earlier', { duration }), text: t('current.alt.earlier', { duration }) }
  return { cls: d >= 5 * 60 ? 'late' : 'later', label: t('current.alt.delta.later', { duration }), text: t('current.alt.later', { duration }) }
}

/** The alternatives, without the connection the journey already takes. */
const rows = computed(() => {
  const p = point.value
  const mine = own.value
  return list.value.flatMap((alt) => {
    const whole = p ? continueWith(p, alt) : null
    if (whole && mine && sameWay(whole.legs, mine.legs)) return []
    return [{ alt, delta: whole && mine ? delta(whole, mine) : null, key: `${alt.dep}|${alt.legs.length}|${rideKey(alt.legs)}` }]
  })
})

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
    <p v-if="point" class="from">{{ t('current.alt.from', { place: point.name, time: formatTime(point.time), goal: goalName }) }}</p>

    <p v-if="!point && !loading" class="info">{{ t('current.alt.none') }}</p>
    <p v-else-if="loading" class="info"><Icon name="spinner" /> {{ t('current.alt.loading') }}</p>
    <p v-else-if="failed && !rows.length" class="error">
      {{ t('current.alt.failed') }}
      <button type="button" class="link" @click="load">{{ t('planner.retry') }}</button>
    </p>
    <p v-else-if="!rows.length" class="info">{{ t('current.alt.empty') }}</p>

    <div v-if="point && !loading && (rows.length || later)" class="list" :class="{ badges: own }">
      <div v-for="r in rows" :key="r.key" class="alt">
        <p v-if="r.delta" class="delta" :class="r.delta.cls" :title="r.delta.text">
          <span aria-hidden="true">{{ r.delta.label }}</span>
          <span class="sr-only">{{ r.delta.text }}</span>
        </p>
        <JourneyCard
          :journey="r.alt"
          :now="journeyNow"
          :from-label="point.name"
          :to-label="goalName"
          hide-save
          :pick-label="t('current.alt.take')"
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
  font-weight: 600;
  color: var(--ink-soft);
}

.info {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0;
  font-size: 14px;
  font-weight: 500;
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
  font-weight: 500;
  color: var(--red-dark);
}

.link {
  padding: 4px 6px;
  border: 0;
  border-radius: 8px;
  background: none;
  font-size: 13px;
  font-weight: 600;
  color: var(--red-dark);
}

.list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* room for the badges sitting on the top edge of the cards */
.list.badges {
  gap: 24px;
  padding-top: 10px;
}

.alt {
  position: relative;
}

/* how much earlier or later at the goal, on the top edge of the card */
.delta {
  position: absolute;
  top: -13px;
  right: 14px;
  z-index: 1;
  margin: 0;
  padding: 2px 10px;
  border-radius: 999px;
  border: 3px solid var(--surface);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.delta.earlier {
  background: var(--green);
  color: #fff;
}

.delta.later {
  background: var(--orange);
  color: #fff;
}

.delta.late {
  background: var(--red);
  color: #fff;
}

.delta.same {
  background: var(--surface-soft);
  color: var(--ink-soft);
  box-shadow: inset 0 0 0 2px var(--line);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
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
