<script setup lang="ts">
/**
 * A finger tapping on the spot it is placed at: the parent positions this
 * (zero-size) element where the tap should go, the fingertip lands there.
 */
</script>

<template>
  <span class="tap-hint" aria-hidden="true">
    <span class="ring" />
    <span class="ring late" />
    <svg class="hand" viewBox="0 0 32 40">
      <path
        d="M11 5.5a3 3 0 0 1 6 0V16l2.6-.3a2.5 2.5 0 0 1 2.8 2.1l2.3-.2a2.5 2.5 0 0 1 2.7 2.3v.4l.6-.1a2.4 2.4 0 0 1 2.7 2.4v5c0 5.3-3.6 9.4-8.8 9.4h-4.3a7 7 0 0 1-5.6-2.8l-6.3-8.3a2.5 2.5 0 0 1 3.9-3.2L11 25V5.5Z"
      />
      <path class="crease" d="M17 16v5M22.4 17.8V22M27 20.4v2.8" />
    </svg>
  </span>
</template>

<style scoped>
.tap-hint {
  position: absolute;
  width: 0;
  height: 0;
  pointer-events: none;
  z-index: 6;
}

.ring {
  position: absolute;
  left: -18px;
  top: -18px;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 2px solid var(--blue);
  background: color-mix(in srgb, var(--blue) 18%, transparent);
  opacity: 0;
  animation: ring 1.8s ease-out infinite;
}

.ring.late {
  animation-delay: 0.18s;
  background: none;
}

.hand {
  position: absolute;
  /* the fingertip (14, 2.5 in the viewBox) sits on the spot */
  left: -14px;
  top: -2.5px;
  width: 32px;
  height: 40px;
  overflow: visible;
  transform-origin: 14px 2.5px;
  animation: tap 1.8s ease-in-out infinite;
  filter: drop-shadow(0 3px 4px rgba(0, 0, 0, 0.22));
}

.hand path {
  /* a white hand with a dark outline, in dark mode too */
  fill: #fff;
  stroke: #23272b;
  stroke-width: 2.2;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.hand .crease {
  fill: none;
  stroke-width: 1.6;
  stroke: #5d646b;
}

@keyframes tap {
  0% {
    transform: translate(10px, 14px) rotate(-14deg);
    opacity: 0;
  }
  18% {
    opacity: 1;
  }
  34% {
    transform: translate(0, 0) rotate(-14deg) scale(1);
  }
  42% {
    transform: translate(0, 0) rotate(-14deg) scale(0.88);
  }
  54% {
    transform: translate(0, 0) rotate(-14deg) scale(1);
  }
  82% {
    transform: translate(0, 0) rotate(-14deg);
    opacity: 1;
  }
  100% {
    transform: translate(10px, 14px) rotate(-14deg);
    opacity: 0;
  }
}

@keyframes ring {
  0%,
  40% {
    transform: scale(0.3);
    opacity: 0;
  }
  44% {
    opacity: 0.9;
  }
  85%,
  100% {
    transform: scale(1.5);
    opacity: 0;
  }
}
</style>
