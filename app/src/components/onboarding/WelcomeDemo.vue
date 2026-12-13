<script setup lang="ts">
import type { ModeGroup } from '@shared/types'
import LineBadge from '../LineBadge.vue'

/** First slide: the app icon with a live "signal" and line badges floating around it. */
defineProps<{ active: boolean }>()

interface Floater {
  mode: ModeGroup
  line: string
  /** position in % of the stage */
  x: number
  y: number
}

const FLOATERS: Floater[] = [
  { mode: 'longdistance', line: 'ICE', x: 18, y: 20 },
  { mode: 'suburban', line: 'S3', x: 80, y: 16 },
  { mode: 'tram', line: '12', x: 88, y: 54 },
  { mode: 'regional', line: 'RE5', x: 74, y: 86 },
  { mode: 'subway', line: 'U2', x: 28, y: 86 },
  { mode: 'bus', line: '42', x: 11, y: 54 },
]

/** a gentle curve from the icon in the middle out to a badge */
function curve(f: Floater): string {
  const mx = (50 + f.x) / 2 + (f.y - 50) * 0.35
  const my = (50 + f.y) / 2 - (f.x - 50) * 0.35
  return `M50 50 Q${mx} ${my} ${f.x} ${f.y}`
}
</script>

<template>
  <div class="welcome" :class="{ play: active }" aria-hidden="true">
    <div class="box">
      <svg class="routes" viewBox="0 0 100 100" preserveAspectRatio="none">
        <path v-for="(f, i) in FLOATERS" :key="f.line" :d="curve(f)" :style="{ animationDelay: `${0.3 + i * 0.08}s` }" />
      </svg>

      <div class="signal">
        <span v-for="i in 3" :key="i" :style="{ animationDelay: `${(i - 1) * 0.8}s` }" />
      </div>

      <svg class="logo" viewBox="0 0 64 64">
        <rect x="4" y="8" width="56" height="50" rx="16" fill="#58A700" />
        <rect x="4" y="4" width="56" height="50" rx="16" fill="#58CC02" />
        <rect x="17" y="15" width="30" height="24" rx="7" fill="#fff" />
        <rect x="21" y="19" width="22" height="9" rx="3" fill="#58CC02" />
        <circle cx="24" cy="34" r="2.5" fill="#58CC02" />
        <circle cx="40" cy="34" r="2.5" fill="#58CC02" />
        <path d="M22 42 l-4 7 M42 42 l4 7" stroke="#fff" stroke-width="4" stroke-linecap="round" />
      </svg>

      <span
        v-for="(f, i) in FLOATERS"
        :key="f.line"
        class="floater"
        :style="{ left: `${f.x}%`, top: `${f.y}%`, animationDelay: `${0.45 + i * 0.09}s` }"
      >
        <span class="bob" :style="{ animationDuration: `${2.6 + (i % 3) * 0.5}s`, animationDelay: `${-i * 0.7}s` }">
          <LineBadge :mode="f.mode" :line="f.line" size="lg" />
        </span>
      </span>
    </div>
  </div>
</template>

<style scoped>
.welcome {
  position: absolute;
  inset: 0;
}

/* routes, icon and badges share one box, so the curves end at the badges */
.box {
  position: absolute;
  inset: 9% 7%;
}

.routes {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.routes path {
  fill: none;
  stroke: var(--line-dark);
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-dasharray: 1 9;
  vector-effect: non-scaling-stroke;
}

.play .routes path {
  animation:
    fade-in 500ms ease both,
    flow 1.6s linear infinite;
}

.floater {
  position: absolute;
  translate: -50% -50%;
}

.signal,
.logo,
.floater {
  will-change: transform;
}

.signal {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 0;
  height: 0;
}

.signal span {
  position: absolute;
  left: -60px;
  top: -60px;
  width: 120px;
  height: 120px;
  border-radius: 50%;
  border: 3px solid color-mix(in srgb, var(--green) 55%, transparent);
  background: color-mix(in srgb, var(--green) 10%, transparent);
  opacity: 0;
}

.play .signal span {
  animation: signal 2.4s ease-out infinite;
}

.logo {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 104px;
  height: 104px;
  margin: -52px 0 0 -52px;
  filter: drop-shadow(0 10px 18px rgba(88, 167, 0, 0.35));
}

.play .logo {
  animation: logo-in 800ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
}

.play .floater {
  animation: pop 520ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
}

.bob {
  display: block;
  animation: bob 3s ease-in-out infinite;
}

.bob :deep(.badge) {
  box-shadow: 0 6px 14px rgba(0, 0, 0, 0.12);
}

@keyframes logo-in {
  0% {
    transform: scale(0.2) rotate(-18deg);
    opacity: 0;
  }
  60% {
    opacity: 1;
  }
  100% {
    transform: none;
  }
}

@keyframes pop {
  from {
    transform: scale(0);
    opacity: 0;
  }
  to {
    transform: none;
    opacity: 1;
  }
}

@keyframes bob {
  0%,
  100% {
    transform: translateY(-5px) rotate(-3deg);
  }
  50% {
    transform: translateY(5px) rotate(3deg);
  }
}

@keyframes signal {
  0% {
    transform: scale(0.6);
    opacity: 0.9;
  }
  100% {
    transform: scale(1.9);
    opacity: 0;
  }
}

@keyframes flow {
  to {
    stroke-dashoffset: -20;
  }
}

@keyframes fade-in {
  from {
    opacity: 0;
  }
}
</style>
