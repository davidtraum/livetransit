<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '../Icon.vue'
import LineBadge from '../LineBadge.vue'
import CoachBubble from './CoachBubble.vue'
import TapHint from './TapHint.vue'
import { useCelebration, type Place } from './demo'

/**
 * The check-in in two taps, like in the trip sheet: "Check in", then the stop
 * to get off at. The position badge turns from "Estimated" to "GPS", points
 * start counting.
 */
const props = defineProps<{ active: boolean }>()
const emit = defineEmits<{ done: [] }>()
const { t } = useI18n()

const PASSED: Place = 'oldTown'
const AHEAD: Place[] = ['central', 'fair', 'airport']
/** where the finger suggests getting off */
const SUGGESTED = 1

const phase = ref<'idle' | 'pick' | 'sharing'>('idle')
const alight = ref<number | null>(null)
const points = ref(0)
const sharing = computed(() => phase.value === 'sharing')
const place = (p: Place) => t(`onboarding.places.${p}`)

const great = useCelebration()
const bubble = computed(() => {
  if (phase.value === 'idle') return t('onboarding.checkin.hint')
  if (phase.value === 'pick') return t('trip.whereAlight')
  return great.shown.value ? t('onboarding.great') : null
})

let pointsTimer: ReturnType<typeof setInterval> | undefined

function start() {
  phase.value = 'pick'
}

function pick(i: number) {
  if (phase.value !== 'pick') return
  alight.value = i
  phase.value = 'sharing'
  points.value = 1
  clearInterval(pointsTimer)
  // the demo runs a little faster than a real minute
  pointsTimer = setInterval(() => points.value++, 2400)
  great.celebrate()
  emit('done')
}

watch(
  () => props.active,
  (active) => {
    clearInterval(pointsTimer)
    great.reset()
    if (!active) return
    phase.value = 'idle'
    alight.value = null
    points.value = 0
  },
)

onBeforeUnmount(() => clearInterval(pointsTimer))
</script>

<template>
  <div class="checkin-demo" :class="phase">
    <CoachBubble :text="bubble" :success="sharing" />

    <div class="card">
      <header>
        <LineBadge mode="suburban" line="S3" />
        <strong class="to">{{ place('airport') }}</strong>
        <span class="position" :class="{ gps: sharing }">
          <Icon name="pin" />
          <Transition name="flip" mode="out-in">
            <span :key="String(sharing)">{{ sharing ? t('trip.position.gps') : t('trip.position.estimated') }}</span>
          </Transition>
        </span>
      </header>

      <ol class="stops">
        <li class="stop passed">
          <span class="rail"><span class="dot" /></span>
          <span class="name">{{ place(PASSED) }}</span>
        </li>
        <li class="vehicle-row" aria-hidden="true">
          <span class="rail">
            <span class="vehicle">
              <span v-if="sharing" class="waves"><i /><i /><i /></span>
              <span class="mini-pill">S3</span>
            </span>
          </span>
          <span v-if="sharing" :key="points" class="plus">+1</span>
        </li>
        <li
          v-for="(p, i) in AHEAD"
          :key="p"
          class="stop"
          :class="{ chosen: alight === i, beyond: alight !== null && i > alight, last: i === AHEAD.length - 1 }"
        >
          <span class="rail"><span class="dot" /></span>
          <button class="name" type="button" :disabled="phase !== 'pick'" @click="pick(i)">
            {{ place(p) }}
            <TapHint v-if="phase === 'pick' && i === SUGGESTED" class="stop-hint" />
          </button>
          <Transition name="pop">
            <span v-if="alight === i" class="flag">{{ t('trip.alight') }}</span>
          </Transition>
        </li>
      </ol>

      <footer>
        <Transition name="swap" mode="out-in">
          <button v-if="phase === 'idle'" key="idle" class="btn btn-primary go" type="button" @click="start">
            <Icon name="checkin" />
            {{ t('trip.checkIn') }}
            <TapHint class="go-hint" />
          </button>
          <div v-else-if="phase === 'sharing'" key="sharing" class="status">
            <span class="live"><span class="pulse" />{{ t('checkin.state.sharing') }}</span>
            <span class="extras">
              <span class="chip chat"><Icon name="chat" />{{ t('chat.title') }}</span>
              <span :key="points" class="chip points">{{ t('profile.ridePoints', points) }}</span>
            </span>
          </div>
          <div v-else key="pick" class="placeholder" />
        </Transition>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.checkin-demo {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 54px 14px 14px;
  background:
    radial-gradient(circle at 1px 1px, rgba(0, 0, 0, 0.07) 1px, transparent 0) 0 0 / 16px 16px,
    linear-gradient(160deg, #f3ecff, #eaf7ff);
}

.card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  max-width: 340px;
  padding: 14px;
  border-radius: var(--radius-lg);
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-float);
}

header {
  display: flex;
  align-items: center;
  gap: 10px;
}

.to {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 16px;
  font-weight: 900;
}

.position {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  padding: 2px 9px 2px 6px;
  border: 2px dashed var(--line);
  border-radius: 999px;
  color: var(--ink-soft);
  font-size: 13px;
  font-weight: 800;
  white-space: nowrap;
  transition:
    background 300ms ease,
    border-color 300ms ease,
    color 300ms ease;
}

.position svg {
  width: 15px;
  height: 15px;
}

.position.gps {
  border-color: transparent;
  background: var(--green-soft);
  color: var(--green-dark);
  font-weight: 900;
  letter-spacing: 0.04em;
  animation: bump 500ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

/* ---- stops on a rail ---- */
.stops {
  list-style: none;
  margin: 0;
  padding: 0;
}

.stops li {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 34px;
}

.rail {
  position: relative;
  align-self: stretch;
  width: 22px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
}

.rail::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 5px;
  margin-left: -2.5px;
  background: var(--green);
}

.passed .rail::before {
  top: 50%;
  background: var(--line-dark);
}

.vehicle-row .rail::before {
  background: linear-gradient(var(--line-dark) 50%, var(--green) 50%);
}

.last .rail::before {
  bottom: 50%;
}

.beyond .rail::before,
.chosen .rail::before {
  background: color-mix(in srgb, var(--green) 30%, transparent);
}

.chosen .rail::before {
  background: linear-gradient(var(--green) 50%, color-mix(in srgb, var(--green) 30%, transparent) 50%);
}

.dot {
  position: relative;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 3px solid var(--green-dark);
  background: #fff;
  transition: transform 250ms ease;
}

.passed .dot {
  border-color: var(--line-dark);
}

.chosen .dot {
  border-color: var(--red);
  transform: scale(1.25);
}

.name {
  position: relative;
  min-width: 0;
  padding: 4px 8px;
  margin-left: -8px;
  border: 2px solid transparent;
  border-radius: 10px;
  background: none;
  font-size: 15px;
  font-weight: 800;
  text-align: left;
  color: var(--ink);
  transition:
    background 200ms ease,
    border-color 200ms ease,
    opacity 200ms ease;
}

.name:disabled {
  cursor: default;
}

.passed .name {
  color: var(--ink-mute);
}

.pick .stop:not(.passed) .name {
  border-color: color-mix(in srgb, var(--blue) 40%, transparent);
  background: var(--blue-soft);
  animation: invite 1.6s ease-in-out infinite;
}

.pick .stop:nth-child(4) .name {
  animation-delay: 0.15s;
}

.pick .stop:nth-child(5) .name {
  animation-delay: 0.3s;
}

.chosen .name {
  font-weight: 900;
}

.beyond .name {
  opacity: 0.45;
}

.stop-hint {
  left: 60%;
  top: 60%;
}

.flag {
  padding: 2px 9px;
  border-radius: 999px;
  border-bottom: 2px solid var(--red-dark);
  background: var(--red);
  color: #fff;
  font-size: 12px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

/* ---- the vehicle between two stops ---- */
.vehicle-row {
  min-height: 30px;
}

.vehicle {
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  animation: nudge 2.4s ease-in-out infinite;
}

.mini-pill {
  position: relative;
  padding: 1px 6px 0;
  border-radius: 8px;
  border: 2px solid #fff;
  border-bottom: 4px solid var(--green-dark);
  background: var(--green);
  color: #fff;
  font-size: 12px;
  font-weight: 900;
  line-height: 1.3;
  box-shadow: 0 2px 5px rgba(0, 0, 0, 0.2);
}

.waves i {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 34px;
  height: 34px;
  margin: -17px 0 0 -17px;
  border-radius: 50%;
  border: 2.5px solid var(--green);
  opacity: 0;
  animation: wave 1.8s ease-out infinite;
}

.waves i:nth-child(2) {
  animation-delay: 0.6s;
}

.waves i:nth-child(3) {
  animation-delay: 1.2s;
}

.plus {
  position: absolute;
  left: 30px;
  top: 0;
  color: var(--orange);
  font-size: 15px;
  font-weight: 900;
  animation: rise 1.4s ease-out forwards;
}

/* ---- footer ---- */
footer {
  min-height: 52px;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.go {
  position: relative;
  width: 100%;
}

.go svg {
  width: 20px;
  height: 20px;
}

.go-hint {
  left: 62%;
  top: 62%;
}

.status {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.live {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 900;
  color: var(--green-dark);
}

.pulse {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--green);
  box-shadow: 0 0 0 0 color-mix(in srgb, var(--green) 60%, transparent);
  animation: pulse 1.6s ease-out infinite;
}

.extras {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 900;
  white-space: nowrap;
}

.chip svg {
  width: 16px;
  height: 16px;
}

.chip.chat {
  background: var(--blue-soft);
  color: var(--blue-dark);
  animation: pop-in 400ms 250ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
}

.chip.points {
  background: var(--orange-soft);
  color: var(--orange-dark);
  animation: bump 450ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

/* short phones: everything a bit tighter, the stop already passed stays out */
@media (max-height: 700px) {
  .checkin-demo {
    padding: 46px 12px 8px;
  }

  .card {
    gap: 6px;
    padding: 10px;
  }

  .stop.passed {
    display: none;
  }

  .stops li {
    min-height: 28px;
  }

  .vehicle-row {
    min-height: 22px;
  }

  .name {
    padding: 2px 8px;
    font-size: 14px;
  }

  footer {
    min-height: 42px;
  }

  .go {
    min-height: 42px;
  }
}

/* ---- transitions ---- */
.flip-enter-active,
.flip-leave-active {
  transition:
    transform 160ms ease,
    opacity 160ms ease;
}

.flip-enter-from,
.flip-leave-to {
  transform: rotateX(90deg);
  opacity: 0;
}

.swap-enter-active {
  transition:
    transform 320ms cubic-bezier(0.34, 1.56, 0.64, 1),
    opacity 200ms ease;
}

.swap-leave-active {
  transition:
    transform 150ms ease,
    opacity 150ms ease;
}

.swap-enter-from {
  transform: translateY(10px) scale(0.95);
  opacity: 0;
}

.swap-leave-to {
  transform: scale(0.95);
  opacity: 0;
}

.pop-enter-active {
  transition: transform 380ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

.pop-enter-from {
  transform: scale(0);
}

@keyframes invite {
  0%,
  100% {
    transform: none;
  }
  50% {
    transform: translateX(4px);
  }
}

@keyframes nudge {
  0%,
  100% {
    transform: translateY(-2px);
  }
  50% {
    transform: translateY(3px);
  }
}

@keyframes wave {
  from {
    transform: scale(0.5);
    opacity: 0.9;
  }
  to {
    transform: scale(1.8);
    opacity: 0;
  }
}

@keyframes rise {
  from {
    transform: translateY(6px);
    opacity: 0;
  }
  25% {
    opacity: 1;
  }
  to {
    transform: translateY(-18px);
    opacity: 0;
  }
}

@keyframes pulse {
  to {
    box-shadow: 0 0 0 10px transparent;
  }
}

@keyframes bump {
  0% {
    transform: scale(0.85);
  }
  60% {
    transform: scale(1.08);
  }
  100% {
    transform: none;
  }
}

@keyframes pop-in {
  from {
    transform: scale(0.6);
    opacity: 0;
  }
  to {
    transform: none;
    opacity: 1;
  }
}
</style>
