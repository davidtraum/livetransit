<script setup lang="ts">
import { computed } from 'vue'
import type { Format } from './formats'

/**
 * A phone or tablet of the store's kind with the app inside: the app runs in
 * an iframe at the device's real viewport, the device is scaled to `width`.
 * Status bar, camera and home indicator are drawn on top, as on the device.
 */
const props = defineProps<{ format: Format; src: string; time: string; width: number }>()

const screen = computed(() => props.format.screen)
const kind = computed(() => props.format.device)
const apple = computed(() => props.format.store === 'apple')
const bezel = computed(() => props.format.bezel)
const outer = computed(() => ({ width: screen.value.width + 2 * bezel.value, height: screen.value.height + 2 * bezel.value }))
const scale = computed(() => props.width / outer.value.width)
</script>

<template>
  <div class="slot" :style="{ width: `${width}px`, height: `${outer.height * scale}px` }">
    <div
      class="device"
      :class="kind"
      :style="{
        width: `${outer.width}px`,
        height: `${outer.height}px`,
        padding: `${bezel}px`,
        borderRadius: `${screen.radius + bezel}px`,
        transform: `scale(${scale})`,
      }"
    >
      <span class="button power" />
      <span v-if="kind === 'iphone'" class="button volume-up" />
      <span v-if="kind === 'iphone'" class="button volume-down" />
      <div class="screen" :style="{ width: `${screen.width}px`, height: `${screen.height}px`, borderRadius: `${screen.radius}px` }">
        <iframe :src="src" :width="screen.width" :height="screen.height" title="Bahnpilot" />

        <!-- status bar: dark on the light app, like the app sets it -->
        <div class="status" :class="{ apple }" :style="{ height: `${screen.top}px` }">
          <span class="time">{{ time }}</span>
          <span v-if="kind === 'iphone'" class="island" />
          <span v-if="kind === 'android-phone'" class="camera" />
          <span class="icons">
            <svg v-if="!apple" class="wifi" viewBox="0 0 18 14"><path d="M9 13.5 0.4 4.6a12.4 12.4 0 0 1 17.2 0Z" /></svg>
            <svg class="signal" viewBox="0 0 18 12">
              <rect x="0" y="8" width="3" height="4" rx="1" />
              <rect x="5" y="5.5" width="3" height="6.5" rx="1" />
              <rect x="10" y="3" width="3" height="9" rx="1" />
              <rect x="15" y="0" width="3" height="12" rx="1" />
            </svg>
            <svg v-if="apple" class="wifi" viewBox="0 0 16 12">
              <path d="M8 11.6 5.6 9.1a3.4 3.4 0 0 1 4.8 0Z" />
              <path d="M8 3.7c2.1 0 4 .8 5.4 2.2l-1.5 1.5a5.5 5.5 0 0 0-7.8 0L2.6 5.9A7.6 7.6 0 0 1 8 3.7Z" />
              <path d="M8 0c3.1 0 6 1.2 8 3.3l-1.5 1.5A9.1 9.1 0 0 0 8 2.1a9.1 9.1 0 0 0-6.5 2.7L0 3.3A11.3 11.3 0 0 1 8 0Z" />
            </svg>
            <svg v-if="apple" class="battery" viewBox="0 0 27 13">
              <rect x="0.5" y="0.5" width="23" height="12" rx="3.6" fill="none" stroke="currentColor" opacity="0.4" />
              <rect x="2" y="2" width="17" height="9" rx="2.2" />
              <path d="M25 4.3v4.4a2.3 2.3 0 0 0 0-4.4Z" opacity="0.45" />
            </svg>
            <svg v-else class="battery" viewBox="0 0 8 14">
              <rect x="0" y="1.4" width="8" height="12.6" rx="1.4" opacity="0.35" />
              <rect x="2.5" y="0" width="3" height="2" rx="0.6" opacity="0.35" />
              <rect x="0" y="4" width="8" height="10" rx="1.4" />
            </svg>
          </span>
        </div>

        <span class="home" :class="{ apple }" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.slot {
  position: relative;
  flex: none;
}

.device {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: top left;
  background: #121417;
  box-shadow:
    inset 0 0 0 1.5px #3a3f45,
    inset 0 0 0 4px #121417,
    0 2px 6px rgba(0, 0, 0, 0.18),
    0 30px 70px rgba(5, 30, 12, 0.35);
}

.device.android-phone,
.device.android-tablet {
  background: #1d2024;
}

.button {
  position: absolute;
  width: 4px;
  border-radius: 2px;
  background: #2a2e33;
}

.power {
  right: -3px;
  top: 22%;
  height: 11%;
}

.volume-up {
  left: -3px;
  top: 19%;
  height: 7%;
}

.volume-down {
  left: -3px;
  top: 28%;
  height: 7%;
}

.ipad .power {
  top: -3px;
  right: 9%;
  width: 7%;
  height: 4px;
}

.android-phone .power {
  top: 26%;
  height: 8%;
}

.android-tablet .power {
  top: -3px;
  left: 12%;
  right: auto;
  width: 7%;
  height: 4px;
}

.screen {
  position: relative;
  overflow: hidden;
  background: #f5f6f7;
  isolation: isolate;
}

iframe {
  display: block;
  border: 0;
}

/* ---- status bar ---- */
.status {
  position: absolute;
  inset: 0 0 auto 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 26px 0 30px;
  color: #000;
  font-family: Inter, system-ui, sans-serif;
  font-weight: 600;
  pointer-events: none;
}

.status.apple .time {
  font-size: 17px;
  letter-spacing: -0.01em;
}

.iphone .status {
  padding: 4px 34px 0 52px;
}

.iphone .status .time {
  width: 64px;
  text-align: center;
}

.ipad .status {
  padding: 0 22px;
}

.ipad .status .time {
  font-size: 13px;
}

.status:not(.apple) {
  padding: 0 22px;
  font-weight: 500;
  font-size: 14px;
}

.icons {
  display: flex;
  align-items: center;
  gap: 6px;
}

.icons svg {
  fill: currentColor;
}

.signal {
  width: 18px;
  height: 12px;
}

.wifi {
  width: 16px;
  height: 12px;
}

.apple .battery {
  width: 27px;
  height: 13px;
}

.status:not(.apple) .wifi {
  width: 17px;
  height: 13px;
}

.status:not(.apple) .signal {
  width: 15px;
  height: 11px;
}

.status:not(.apple) .battery {
  width: 8px;
  height: 14px;
}

.island {
  position: absolute;
  left: 50%;
  top: 11px;
  width: 126px;
  height: 37px;
  margin-left: -63px;
  border-radius: 20px;
  background: #000;
}

.camera {
  position: absolute;
  left: 50%;
  top: 11px;
  width: 18px;
  height: 18px;
  margin-left: -9px;
  border-radius: 50%;
  background: #000;
}

/* ---- home indicator / gesture bar ---- */
.home {
  position: absolute;
  left: 50%;
  bottom: 8px;
  width: 108px;
  height: 4px;
  margin-left: -54px;
  border-radius: 2px;
  background: rgba(0, 0, 0, 0.55);
  pointer-events: none;
}

.home.apple {
  width: 140px;
  height: 5px;
  margin-left: -70px;
  border-radius: 3px;
  background: #000;
}

.ipad .home {
  width: 300px;
  margin-left: -150px;
  bottom: 7px;
}
</style>
