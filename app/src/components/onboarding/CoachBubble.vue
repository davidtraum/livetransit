<script setup lang="ts">
import Icon from '../Icon.vue'

/** What to try in a demo (blue), or that it worked (green). Nothing when `text` is null. */
defineProps<{ text: string | null; success?: boolean }>()
</script>

<template>
  <div class="slot" aria-live="polite">
    <!-- the bubble bobs forever: only its transition says when it is gone -->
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
  border-bottom: 3px solid var(--blue-dark);
  background: var(--blue);
  color: #fff;
  font-size: 14px;
  font-weight: 900;
  line-height: 1.2;
  box-shadow: 0 6px 16px rgba(28, 176, 246, 0.35);
  animation: bob 2.4s ease-in-out infinite;
}

.bubble.success {
  border-bottom-color: var(--green-dark);
  background: var(--green);
  box-shadow: 0 6px 16px rgba(88, 204, 2, 0.35);
  animation: none;
}

.dot {
  width: 9px;
  height: 9px;
  flex-shrink: 0;
  border-radius: 50%;
  background: #fff;
  animation: blink 1.2s ease-in-out infinite;
}

.check {
  width: 17px;
  height: 17px;
  flex-shrink: 0;
  stroke-width: 3.4;
}

.bubble-enter-active {
  transition:
    transform 320ms cubic-bezier(0.34, 1.56, 0.64, 1),
    opacity 200ms ease;
}

.bubble-leave-active {
  transition:
    transform 160ms ease,
    opacity 160ms ease;
}

.bubble-enter-from {
  transform: translateY(-8px) scale(0.7);
  opacity: 0;
}

.bubble-leave-to {
  transform: scale(0.9);
  opacity: 0;
}

@keyframes bob {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-3px);
  }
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
