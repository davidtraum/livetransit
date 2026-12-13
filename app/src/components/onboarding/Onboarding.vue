<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { finishOnboarding, onboardingOpen } from '@/composables/useOnboarding'
import { onBack } from '@/lib/back'
import Icon from '../Icon.vue'
import ChatDemo from './ChatDemo.vue'
import CheckinDemo from './CheckinDemo.vue'
import LiveDemo from './LiveDemo.vue'
import MapDemo from './MapDemo.vue'
import WelcomeDemo from './WelcomeDemo.vue'

/**
 * The tutorial on the first start: a welcome and four slides (find your train,
 * check in, the chat on board, live updates), each with a small demo to try
 * out. Swipe, tap the progress bar or use the buttons; skipping counts as seen.
 */
const { t } = useI18n()
const route = useRoute()

const SLIDES = [
  { id: 'welcome', demo: WelcomeDemo, accent: 'var(--green)', tryIt: false },
  { id: 'find', demo: MapDemo, accent: 'var(--blue)', tryIt: true },
  { id: 'checkin', demo: CheckinDemo, accent: 'var(--purple-dark)', tryIt: true },
  { id: 'chat', demo: ChatDemo, accent: 'var(--orange)', tryIt: true },
  { id: 'live', demo: LiveDemo, accent: 'var(--navy)', tryIt: true },
] as const

// the privacy page is linked from Google's sign-in consent screen: no tutorial in front of it
const open = computed(() => onboardingOpen.value && route.name !== 'privacy')
const step = ref(0)
/** the demo of a slide was tried out: its "next" button invites to go on */
const tried = ref<boolean[]>(SLIDES.map((s) => !s.tryIt))
const last = computed(() => step.value === SLIDES.length - 1)
/** features are counted without the welcome: "step 1 of 4" is finding your train */
const features = SLIDES.length - 1

const dialog = ref<HTMLElement>()
const viewport = ref<HTMLElement>()

function go(i: number) {
  step.value = Math.min(SLIDES.length - 1, Math.max(0, i))
}

function next() {
  if (last.value) finishOnboarding()
  else go(step.value + 1)
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'ArrowRight') go(step.value + 1)
  else if (e.key === 'ArrowLeft') go(step.value - 1)
  else if (e.key === 'Escape') finishOnboarding()
  else return
  e.preventDefault()
}

// ---- Android back button: one slide back, on the first one it closes ----
let releaseBack: (() => void) | null = null

watch(
  open,
  async (isOpen) => {
    releaseBack?.()
    releaseBack = null
    if (!isOpen) return
    releaseBack = onBack(() => (step.value > 0 ? go(step.value - 1) : finishOnboarding()))
    await nextTick()
    dialog.value?.focus()
  },
  { immediate: true },
)

onBeforeUnmount(() => releaseBack?.())

// ---- swiping between slides ----
const dragX = ref(0)
const dragging = ref(false)
let pointer: { id: number; x: number; y: number; at: number; axis: 'x' | 'y' | null } | null = null
/** a swipe ends with a click on whatever is under the finger; that is not a tap */
let swallowClick = false

function onPointerDown(e: PointerEvent) {
  if (e.pointerType === 'mouse' && e.button !== 0) return
  swallowClick = false
  pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now(), axis: null }
}

function onPointerMove(e: PointerEvent) {
  if (!pointer || e.pointerId !== pointer.id) return
  const dx = e.clientX - pointer.x
  const dy = e.clientY - pointer.y
  if (!pointer.axis) {
    if (Math.hypot(dx, dy) < 10) return
    pointer.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    if (pointer.axis === 'x') {
      dragging.value = true
      viewport.value?.setPointerCapture(e.pointerId)
    }
  }
  if (pointer.axis !== 'x') return
  // a little resistance past the first and the last slide
  const beyond = (step.value === 0 && dx > 0) || (last.value && dx < 0)
  dragX.value = beyond ? dx * 0.3 : dx
}

function onPointerUp(e: PointerEvent) {
  if (!pointer || e.pointerId !== pointer.id) return
  const p = pointer
  pointer = null
  if (!dragging.value) return
  swallowClick = true
  const dx = dragX.value
  const width = viewport.value?.clientWidth ?? 360
  const flick = performance.now() - p.at < 280 && Math.abs(dx) > 30
  dragging.value = false
  dragX.value = 0
  if (dx < 0 && (flick || -dx > width * 0.2)) go(step.value + 1)
  else if (dx > 0 && (flick || dx > width * 0.2)) go(step.value - 1)
}

function onPointerCancel() {
  pointer = null
  dragging.value = false
  dragX.value = 0
}

function onClickCapture(e: MouseEvent) {
  if (!swallowClick) return
  swallowClick = false
  e.stopPropagation()
  e.preventDefault()
}
</script>

<template>
  <Teleport to="body">
    <Transition name="onboarding">
      <div v-if="open" class="onboarding" :style="{ '--accent': SLIDES[step].accent }">
        <section
          ref="dialog"
          class="dialog"
          role="dialog"
          aria-modal="true"
          :aria-label="t('onboarding.label')"
          tabindex="-1"
          @keydown="onKey"
        >
          <div class="bg" aria-hidden="true">
            <span class="blob one" />
            <span class="blob two" />
            <span class="blob three" />
          </div>

          <header class="top">
            <div class="progress">
              <button
                v-for="(s, i) in SLIDES"
                :key="s.id"
                class="seg"
                :class="{ on: i <= step }"
                type="button"
                :aria-label="t('onboarding.goTo', { n: i + 1 })"
                :aria-current="i === step ? 'step' : undefined"
                @click="go(i)"
              >
                <span class="fill" />
              </button>
            </div>
            <button class="skip" :class="{ gone: last }" type="button" :tabindex="last ? -1 : 0" @click="finishOnboarding">
              {{ t('onboarding.skip') }}
            </button>
          </header>

          <div
            ref="viewport"
            class="viewport"
            @pointerdown="onPointerDown"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp"
            @pointercancel="onPointerCancel"
            @click.capture="onClickCapture"
          >
            <div
              class="track"
              :class="{ dragging }"
              :style="{ transform: `translate3d(calc(${-step * 100}% + ${dragX}px), 0, 0)` }"
            >
              <article
                v-for="(s, i) in SLIDES"
                :key="s.id"
                class="slide"
                :class="[s.id, { active: i === step }]"
                :inert="i !== step"
                :aria-hidden="i !== step"
              >
                <div class="stage" :class="{ bare: !s.tryIt }" :role="s.tryIt ? 'group' : undefined" :aria-label="s.tryIt ? t('onboarding.demo') : undefined">
                  <component :is="s.demo" :active="open && i === step" @done="tried[i] = true" />
                </div>
                <div class="copy">
                  <p v-if="i > 0" class="count">{{ t('onboarding.step', { n: i, total: features }) }}</p>
                  <h2>{{ t(`onboarding.${s.id}.title`) }}</h2>
                  <p class="text">{{ t(`onboarding.${s.id}.text`) }}</p>
                </div>
              </article>
            </div>
          </div>

          <footer class="bottom">
            <button
              class="icon-btn back"
              :class="{ gone: step === 0 }"
              type="button"
              :tabindex="step === 0 ? -1 : 0"
              :aria-label="t('common.back')"
              @click="go(step - 1)"
            >
              <Icon name="chevron" />
            </button>
            <button class="btn btn-primary next" :class="{ ready: tried[step] }" type="button" @click="next">
              <Transition name="label" mode="out-in">
                <span :key="String(last)" class="next-label">
                  {{ last ? t('onboarding.start') : t('onboarding.next') }}
                  <Icon v-if="!last" name="chevron" />
                </span>
              </Transition>
            </button>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.onboarding {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  background: var(--surface);
}

.dialog {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  padding: calc(var(--safe-top) + 10px) calc(var(--safe-right) + 18px) calc(var(--safe-bottom) + 16px)
    calc(var(--safe-left) + 18px);
  background: var(--surface);
  outline: none;
  transition: transform 380ms cubic-bezier(0.22, 1, 0.36, 1);
}

/* ---- soft color blobs that follow the slide's accent ---- */
.bg {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}

.blob {
  position: absolute;
  border-radius: 50%;
  background-color: var(--accent);
  filter: blur(48px);
  opacity: 0.22;
  transition: background-color 700ms ease;
  animation: drift 14s ease-in-out infinite alternate;
}

.blob.one {
  width: 300px;
  height: 300px;
  left: -110px;
  top: -90px;
}

.blob.two {
  width: 240px;
  height: 240px;
  right: -100px;
  top: 30%;
  opacity: 0.14;
  animation-duration: 18s;
  animation-delay: -6s;
}

.blob.three {
  width: 260px;
  height: 260px;
  left: 20%;
  bottom: -160px;
  opacity: 0.16;
  animation-duration: 16s;
  animation-delay: -3s;
}

/* ---- top: progress and skip ---- */
.top {
  position: relative;
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 44px;
}

.progress {
  flex: 1;
  display: flex;
  gap: 6px;
}

.seg {
  flex: 1;
  padding: 10px 0;
  border: 0;
  background: none;
}

.seg::before {
  content: '';
  display: block;
  height: 7px;
  border-radius: 999px;
  background: var(--line);
}

.seg {
  position: relative;
}

.fill {
  position: absolute;
  left: 0;
  top: 10px;
  height: 7px;
  width: 100%;
  border-radius: 999px;
  background: var(--accent);
  transform: scaleX(0);
  transform-origin: left center;
  transition:
    transform 450ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 700ms ease;
}

.seg.on .fill {
  transform: none;
}

.skip {
  flex-shrink: 0;
  min-height: 40px;
  padding: 0 4px;
  border: 0;
  background: none;
  color: var(--ink-mute);
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  transition: opacity 200ms ease;
}

.skip:hover {
  color: var(--ink-soft);
}

.gone {
  visibility: hidden;
  opacity: 0;
}

/* ---- slides ---- */
.viewport {
  position: relative;
  flex: 1;
  min-height: 0;
  margin: 0 calc(-18px - var(--safe-right)) 0 calc(-18px - var(--safe-left));
  overflow: hidden;
  touch-action: pan-y;
}

.track {
  display: flex;
  height: 100%;
  transition: transform 480ms cubic-bezier(0.22, 1, 0.36, 1);
  will-change: transform;
}

.track.dragging {
  transition: none;
}

.slide {
  flex: 0 0 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 8px calc(var(--safe-right) + 18px) 4px calc(var(--safe-left) + 18px);
  overflow-y: auto;
  overscroll-behavior: contain;
  /* a slide scrolls on its own: without this, the browser could take a sideways swipe for itself */
  touch-action: pan-y;
}

.stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 250px;
  max-height: 420px;
  border-radius: 26px;
  border: 2px solid var(--line);
  border-bottom-width: 5px;
  background: var(--surface-soft);
  overflow: hidden;
  isolation: isolate;
  box-shadow: 0 14px 30px -14px color-mix(in srgb, var(--accent) 60%, transparent);
  transform: scale(0.94);
  opacity: 0.5;
  transition:
    transform 500ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 400ms ease,
    box-shadow 700ms ease;
}

.stage.bare {
  border: 0;
  background: none;
  box-shadow: none;
  overflow: visible;
}

.slide.active .stage {
  transform: none;
  opacity: 1;
}

.copy > * {
  opacity: 0;
  transform: translateY(14px);
  transition:
    opacity 200ms ease,
    transform 200ms ease;
}

.slide.active .copy > * {
  opacity: 1;
  transform: none;
  transition:
    opacity 450ms ease,
    transform 550ms cubic-bezier(0.22, 1, 0.36, 1);
}

.slide.active .copy > :nth-child(1) {
  transition-delay: 120ms;
}

.slide.active .copy > :nth-child(2) {
  transition-delay: 190ms;
}

.slide.active .copy > :nth-child(3) {
  transition-delay: 260ms;
}

.copy {
  flex: none;
}

.count {
  margin: 0 0 4px;
  color: var(--accent);
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

h2 {
  margin: 0;
  color: var(--ink);
  font-size: 26px;
  font-weight: 900;
  line-height: 1.15;
  letter-spacing: -0.01em;
  text-wrap: balance;
}

.welcome h2 {
  font-size: 29px;
  text-align: center;
}

.text {
  margin: 8px 0 0;
  color: var(--ink-soft);
  font-size: 16px;
  font-weight: 700;
  line-height: 1.45;
  text-wrap: pretty;
}

.welcome .text {
  text-align: center;
}

/* ---- bottom: back and next ---- */
.bottom {
  position: relative;
  display: flex;
  gap: 10px;
  padding-top: 14px;
}

.back svg {
  transform: rotate(180deg);
}

.next {
  flex: 1;
  min-height: 52px;
  font-size: 16px;
}

.next-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.next-label svg {
  width: 20px;
  height: 20px;
  stroke-width: 3.2;
}

.next.ready {
  animation: glow 1.8s ease-in-out infinite;
}

.next.ready .next-label svg {
  animation: nudge 1.8s ease-in-out infinite;
}

.label-enter-active,
.label-leave-active {
  transition:
    transform 180ms ease,
    opacity 180ms ease;
}

.label-enter-from {
  transform: translateY(8px);
  opacity: 0;
}

.label-leave-to {
  transform: translateY(-8px);
  opacity: 0;
}

/* ---- opening and closing ---- */
.onboarding-enter-active,
.onboarding-leave-active {
  transition: opacity 320ms ease;
}

.onboarding-enter-from,
.onboarding-leave-to {
  opacity: 0;
}

.onboarding-enter-from .dialog {
  transform: translateY(28px) scale(0.97);
}

.onboarding-leave-to .dialog {
  transform: scale(1.05);
}

@keyframes drift {
  from {
    transform: translate(0, 0) scale(1);
  }
  to {
    transform: translate(40px, 30px) scale(1.15);
  }
}

@keyframes glow {
  0%,
  100% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--green) 45%, transparent);
  }
  50% {
    box-shadow: 0 0 0 7px color-mix(in srgb, var(--green) 0%, transparent);
  }
}

@keyframes nudge {
  0%,
  100% {
    transform: none;
  }
  50% {
    transform: translateX(4px);
  }
}

/* ---- tablets & desktop: a card in front of the dimmed app ---- */
@media (min-width: 768px) {
  .onboarding {
    align-items: center;
    justify-content: center;
    padding: 24px;
    background: rgba(40, 40, 40, 0.38);
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
  }

  .dialog {
    flex: none;
    width: 460px;
    height: min(800px, 100%);
    padding: 16px 22px 20px;
    border-radius: 30px;
    box-shadow: 0 30px 80px rgba(0, 0, 0, 0.25);
  }

  .viewport {
    margin: 0 -22px;
  }

  .slide {
    padding: 8px 22px 4px;
  }
}

/* short phones: the demo keeps the room it needs, the text gets a little smaller */
@media (max-height: 700px) {
  .slide {
    gap: 14px;
  }

  .stage {
    flex-shrink: 0;
    min-height: 300px;
  }

  .count {
    font-size: 12px;
  }

  h2 {
    font-size: 22px;
  }

  .welcome h2 {
    font-size: 25px;
  }

  .text {
    margin-top: 6px;
    font-size: 14.5px;
    line-height: 1.4;
  }
}
</style>

<style>
/* less motion if the system asks for it; the demos still work, just without moving around */
@media (prefers-reduced-motion: reduce) {
  .onboarding,
  .onboarding *,
  .onboarding *::before,
  .onboarding *::after {
    animation-duration: 1ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 1ms !important;
    transition-delay: 0ms !important;
  }
}
</style>
