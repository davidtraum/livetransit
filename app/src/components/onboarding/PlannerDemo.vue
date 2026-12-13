<script setup lang="ts">
import type { ModeGroup } from '@shared/types'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatDuration, formatTime } from '@/lib/clock'
import Icon from '../Icon.vue'
import LineBadge from '../LineBadge.vue'
import CoachBubble from './CoachBubble.vue'
import TapHint from './TapHint.vue'
import { reducedMotion, useCelebration, type Place } from './demo'

/**
 * The journey planner in a nutshell: start and destination type themselves,
 * one tap on search, the connections slide in; the first one is already on
 * its way and can be followed live.
 */
const props = defineProps<{ active: boolean }>()
const emit = defineEmits<{ done: [] }>()
const { t } = useI18n()

const FROM: Place = 'oldTown'
const TO: Place = 'airport'
const place = (p: Place) => t(`onboarding.places.${p}`)

const phase = ref<'typing' | 'ready' | 'searching' | 'results'>('typing')
const typedFrom = ref('')
const typedTo = ref('')
const typing = ref<'from' | 'to' | null>(null)

interface Journey {
  /** minutes from the start time of the demo */
  in: number
  minutes: number
  rides: { mode: ModeGroup; line: string }[]
  live?: string
}

const JOURNEYS: Journey[] = [
  { in: 4, minutes: 29, rides: [{ mode: 'suburban', line: 'S3' }], live: 'S3' },
  { in: 13, minutes: 36, rides: [{ mode: 'tram', line: '12' }, { mode: 'regional', line: 'RE5' }] },
  { in: 22, minutes: 41, rides: [{ mode: 'bus', line: '42' }, { mode: 'subway', line: 'U2' }] },
]

/** the demo starts on the next full five minutes, so the times look like real ones */
const base = ref(0)
const journeys = computed(() =>
  JOURNEYS.map((j) => {
    const dep = base.value + j.in * 60
    return { ...j, dep: formatTime(dep), arr: formatTime(dep + j.minutes * 60), duration: formatDuration(j.minutes * 60) }
  }),
)

const great = useCelebration()
const bubble = computed(() => {
  if (phase.value === 'ready') return t('onboarding.planner.hint')
  if (phase.value === 'results' && great.shown.value) return t('onboarding.great')
  return null
})

let timers: ReturnType<typeof setTimeout>[] = []
const later = (ms: number) => new Promise<void>((resolve) => timers.push(setTimeout(resolve, ms)))
/** bumped on every restart, so an old typing run stops */
let run = 0

async function type(target: typeof typedFrom, text: string, which: 'from' | 'to', gen: number) {
  typing.value = which
  for (const ch of Array.from(text)) {
    await later(55 + Math.random() * 50)
    if (gen !== run) return
    target.value += ch
  }
  typing.value = null
}

async function restart() {
  const gen = ++run
  timers.forEach(clearTimeout)
  timers = []
  great.reset()
  base.value = Math.ceil(Date.now() / 300_000) * 300
  phase.value = 'typing'
  typedFrom.value = ''
  typedTo.value = ''
  typing.value = null
  if (reducedMotion()) {
    typedFrom.value = place(FROM)
    typedTo.value = place(TO)
    phase.value = 'ready'
    return
  }
  await later(450)
  if (gen !== run) return
  await type(typedFrom, place(FROM), 'from', gen)
  await later(250)
  if (gen !== run) return
  await type(typedTo, place(TO), 'to', gen)
  if (gen === run) phase.value = 'ready'
}

async function search() {
  if (phase.value === 'searching' || phase.value === 'results') return
  const gen = ++run
  timers.forEach(clearTimeout)
  timers = []
  typedFrom.value = place(FROM)
  typedTo.value = place(TO)
  typing.value = null
  phase.value = 'searching'
  await later(reducedMotion() ? 0 : 750)
  if (gen !== run) return
  phase.value = 'results'
  great.celebrate()
  emit('done')
}

watch(
  () => props.active,
  (active) => {
    if (active) void restart()
    else {
      run++
      timers.forEach(clearTimeout)
      timers = []
    }
  },
)

onBeforeUnmount(() => {
  run++
  timers.forEach(clearTimeout)
})
</script>

<template>
  <div class="planner-demo" :class="phase">
    <CoachBubble :text="bubble" :success="phase === 'results'" />

    <div class="panel">
      <div class="form" :class="{ compact: phase === 'results' }">
        <div class="field" :class="{ focus: typing === 'from' }">
          <span class="marker from" />
          <span class="label">{{ t('planner.from') }}</span>
          <span class="value">{{ typedFrom }}<span v-if="typing === 'from'" class="caret" /></span>
        </div>
        <div class="field" :class="{ focus: typing === 'to' }">
          <span class="marker to" />
          <span class="label">{{ t('planner.to') }}</span>
          <span class="value">{{ typedTo }}<span v-if="typing === 'to'" class="caret" /></span>
        </div>
        <span class="swap" aria-hidden="true"><Icon name="swap" /></span>
      </div>

      <button
        v-if="phase !== 'results'"
        class="btn btn-blue search"
        type="button"
        :disabled="phase === 'searching'"
        @click="search"
      >
        <Icon :name="phase === 'searching' ? 'spinner' : 'search'" />
        {{ t('planner.search') }}
        <TapHint v-if="phase === 'ready'" class="search-hint" />
      </button>

      <TransitionGroup v-else tag="ol" name="card" class="results" appear>
        <li v-for="(j, i) in journeys" :key="j.in" class="journey" :style="{ transitionDelay: `${i * 110}ms` }">
          <div class="times">
            <strong>{{ j.dep }} → {{ j.arr }}</strong>
            <span class="duration">{{ j.duration }}</span>
          </div>
          <div class="rides">
            <template v-for="(r, k) in j.rides" :key="k">
              <Icon v-if="k" name="chevron" class="sep" />
              <LineBadge :mode="r.mode" :line="r.line" size="sm" />
            </template>
            <span class="transfers">{{ t('journey.transfers', j.rides.length - 1) }}</span>
            <span v-if="j.live" class="live"><span class="pulse" />{{ t('journey.liveChip', { line: j.live }) }}</span>
          </div>
        </li>
      </TransitionGroup>
    </div>
  </div>
</template>

<style scoped>
.planner-demo {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 54px 14px 14px;
  background:
    radial-gradient(circle at 1px 1px, rgba(0, 0, 0, 0.07) 1px, transparent 0) 0 0 / 16px 16px,
    linear-gradient(160deg, #fff3e0, #eaf7ff);
}

.panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  max-width: 340px;
}

/* ---- the form ---- */
.form {
  position: relative;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius);
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-float);
  overflow: hidden;
  transition: transform 300ms ease;
}

.field {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  padding: 0 52px 0 14px;
  transition:
    background 200ms ease,
    min-height 300ms ease;
}

.field + .field {
  border-top: 2px solid var(--line);
}

.field.focus {
  background: var(--blue-soft);
}

.compact .field {
  min-height: 36px;
}

.marker {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  border-radius: 50%;
}

.marker.from {
  border: 3px solid var(--green);
}

.marker.to {
  background: var(--red);
  box-shadow: inset 0 0 0 3px #fff;
  border: 2px solid var(--red);
}

.label {
  width: 52px;
  flex-shrink: 0;
  color: var(--ink-mute);
  font-size: 12px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.value {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 15px;
  font-weight: 900;
}

.caret {
  display: inline-block;
  width: 2px;
  height: 1.1em;
  margin-left: 1px;
  vertical-align: -0.15em;
  background: var(--blue);
  animation: caret 0.8s steps(1) infinite;
}

.swap {
  position: absolute;
  right: 10px;
  top: 50%;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  margin-top: -17px;
  border-radius: 50%;
  border: 2px solid var(--line);
  background: var(--surface);
  color: var(--ink-soft);
}

.swap svg {
  width: 18px;
  height: 18px;
}

.search {
  position: relative;
  width: 100%;
}

.search svg {
  width: 20px;
  height: 20px;
}

.ready .search {
  animation: breathe 1.6s ease-in-out infinite;
}

.search:disabled {
  cursor: default;
}

.search-hint {
  left: 66%;
  top: 62%;
}

/* ---- results ---- */
.results {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.journey {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: var(--radius);
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
}

.journey:first-child {
  border-color: color-mix(in srgb, var(--green) 45%, transparent);
}

.times {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 16px;
  font-weight: 900;
}

.duration {
  color: var(--ink-soft);
  font-size: 13px;
  font-weight: 800;
}

.rides {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.sep {
  width: 14px;
  height: 14px;
  color: var(--ink-mute);
}

.transfers {
  margin-left: 4px;
  color: var(--ink-soft);
  font-size: 13px;
  font-weight: 800;
}

.live {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  padding: 3px 10px;
  border-radius: 999px;
  border: 2px solid color-mix(in srgb, var(--green) 45%, transparent);
  background: var(--green-soft);
  color: var(--green-dark);
  font-size: 12px;
  font-weight: 900;
  animation: breathe 1.6s ease-in-out infinite;
}

.pulse {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--green);
  animation: blink 1.2s ease-in-out infinite;
}

.card-enter-active {
  transition:
    transform 450ms cubic-bezier(0.34, 1.4, 0.64, 1),
    opacity 300ms ease;
}

.card-enter-from {
  transform: translateY(24px) scale(0.96);
  opacity: 0;
}

@keyframes caret {
  50% {
    opacity: 0;
  }
}

@keyframes breathe {
  0%,
  100% {
    transform: none;
  }
  50% {
    transform: scale(1.04);
  }
}

@keyframes blink {
  50% {
    opacity: 0.35;
  }
}
</style>
