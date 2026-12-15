<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { Locale } from '@/i18n/detect'
import de from '@/i18n/de'
import en from '@/i18n/en'
import it from '@/i18n/it'
import pl from '@/i18n/pl'
import Device from './Device.vue'
import { SCENES, type Format, type SceneId } from './formats'
import { scene as data } from './scene'

/**
 * One store screenshot, laid out in CSS pixels (the image size divided by the
 * format's scale): the headline on the brand green, below it the device with
 * the app showing the scene.
 */
const props = defineProps<{ format: Format; scene: SceneId; lang: Locale }>()

const MESSAGES = { de, en, pl, it }

const width = computed(() => props.format.width / props.format.scale)
const height = computed(() => props.format.height / props.format.scale)
const tablet = computed(() => props.format.device === 'ipad' || props.format.device === 'android-tablet')

const headline = computed(() => MESSAGES[props.lang].screenshots[props.scene])
/** all headlines of the language: they get one size, the one where the longest still fits */
const headlines = computed(() => SCENES.map((s) => MESSAGES[props.lang].screenshots[s]))

/** Sizes relative to the width, so every format looks alike; 9:16 is short, there the margins are smaller. */
const layout = computed(() => {
  const w = width.value
  const short = height.value / w < 1.9
  const font = w * (tablet.value ? 0.062 : 0.094)
  const top = w * (tablet.value ? 0.075 : short ? 0.085 : 0.13)
  // room for two lines, so the device sits at the same height on every screenshot
  const titleHeight = font * 1.12 * 2
  const gap = w * (tablet.value ? 0.06 : short ? 0.06 : 0.075)
  const bottom = w * (tablet.value ? 0.07 : short ? 0.06 : 0.09)
  const room = height.value - top - titleHeight - gap - bottom
  const { screen: s, bezel } = props.format
  const deviceWidth = Math.min(w * 0.86, (room / (s.height + 2 * bezel)) * (s.width + 2 * bezel))
  return { font, top, titleHeight, gap, deviceWidth }
})

// long headlines get smaller until all of them fit on two lines, the same size on every screenshot
const fit = ref(1)
const probes = ref<HTMLElement[]>([])

const overflows = () => probes.value.some((h) => (h.firstElementChild as HTMLElement).offsetHeight > h.clientHeight + 1)

async function fitTitles() {
  fit.value = 1
  await document.fonts.ready
  await nextTick()
  while (fit.value > 0.6 && overflows()) {
    fit.value -= 0.02
    await nextTick()
  }
}

onMounted(fitTitles)
watch(headlines, fitTitles)

const src = computed(() => {
  const s = props.format.screen
  const q = new URLSearchParams({ scene: props.scene, lang: props.lang, top: String(s.top), bottom: String(s.bottom) })
  return `/shot.html?${q}`
})

/** The clock in the status bar shows the moment of the scene, like the times in the app. */
const time = computed(() =>
  new Date(data.time * 1000).toLocaleTimeString(props.lang, { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }),
)
</script>

<template>
  <div class="frame" :class="scene" :style="{ width: `${width}px`, height: `${height}px` }" :lang="lang">
    <span class="glow one" />
    <span class="glow two" />
    <h1 :style="{ fontSize: `${layout.font * fit}px`, marginTop: `${layout.top}px`, height: `${layout.titleHeight}px`, marginBottom: `${layout.gap}px` }">
      <span class="text">{{ headline }}</span>
    </h1>
    <!-- the headlines of the other screenshots, invisible, to find the size for all -->
    <h1
      v-for="h in headlines"
      ref="probes"
      :key="h"
      class="probe"
      aria-hidden="true"
      :style="{ fontSize: `${layout.font * fit}px`, height: `${layout.titleHeight}px` }"
    >
      <span class="text">{{ h }}</span>
    </h1>
    <Device :format="format" :src="src" :time="time" :width="layout.deviceWidth" />
  </div>
</template>

<style scoped>
.frame {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  overflow: hidden;
  background: linear-gradient(170deg, #3dae56 0%, #2f9e44 42%, #1f6f30 100%);
  font-family: Inter, system-ui, sans-serif;
}

/* soft light in the corners, so the green is not flat */
.glow {
  position: absolute;
  border-radius: 50%;
  pointer-events: none;
}

.glow.one {
  width: 90%;
  aspect-ratio: 1;
  top: -28%;
  right: -38%;
  background: radial-gradient(closest-side, rgba(255, 255, 255, 0.22), rgba(255, 255, 255, 0));
}

.glow.two {
  width: 120%;
  aspect-ratio: 1;
  bottom: -50%;
  left: -55%;
  background: radial-gradient(closest-side, rgba(10, 60, 25, 0.35), rgba(10, 60, 25, 0));
}

h1 {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 86%;
  margin-left: auto;
  margin-right: auto;
  color: #fff;
  font-weight: 700;
  line-height: 1.12;
  letter-spacing: -0.025em;
  text-align: center;
  text-wrap: balance;
  text-shadow: 0 1px 12px rgba(0, 40, 10, 0.18);
}

.text {
  display: block;
}

.probe {
  position: absolute;
  top: 0;
  visibility: hidden;
}
</style>
