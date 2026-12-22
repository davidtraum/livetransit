<script setup lang="ts">
import Icon from '../Icon.vue'

/** What to try in a demo (blue), or that it worked (green). Nothing when `text` is null. */
defineProps<{ text: string | null; success?: boolean }>()
</script>

<template>
  <div class="slot" aria-live="polite">
    <!-- the dot blinks forever: only the bubble's transition says when it is gone -->
    <Transition name="bubble" mode="out-in" type="transition">
      <div v-if="text" :key="text" class="bubble" :class="{ success }">
        <Icon v-if="success" name="check" class="check" />
        <span v-else class="dot" />
        {{ text }}
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.slot {
  position: absolute;
  top: 12px;
  left: 12px;
  right: 12px;
  z-index: 7;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.bubble {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  padding: 7px 14px 7px 12px;
  border-radius: 999px;
  background: var(--ink);
  color: var(--on-ink);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.2;
  box-shadow: var(--shadow-float);
}

.bubble.success {
  background: var(--green);
  color: #fff;
}

.dot {
  width: 9px;
  height: 9px;
  flex-shrink: 0;
  border-radius: 50%;
  background: currentColor;
  animation: blink 1.2s ease-in-out infinite;
}

.check {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  stroke-width: 2.8;
}

.bubble-enter-active {
  transition:
    transform 320ms cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity 200ms ease;
}

.bubble-leave-active {
  transition:
    transform 160ms ease,
    opacity 160ms ease;
}

.bubble-enter-from {
  transform: translateY(-6px);
  opacity: 0;
}

.bubble-leave-to {
  opacity: 0;
}

@keyframes blink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}
</style>
