<script setup lang="ts">
import { toastMessage } from '@/composables/useToast'
</script>

<template>
  <Transition name="toast">
    <div v-if="toastMessage" class="toast" role="alert">{{ toastMessage }}</div>
  </Transition>
</template>

<style scoped>
.toast {
  max-width: min(92vw, 420px);
  padding: 12px 18px;
  border-radius: var(--radius);
  border-bottom: 4px solid #2f2f2f;
  background: var(--ink);
  color: #fff;
  font-weight: 800;
  text-align: center;
  box-shadow: var(--shadow-float);
}

.toast-enter-active,
.toast-leave-active {
  transition:
    opacity 180ms ease,
    transform 180ms ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}
</style>
