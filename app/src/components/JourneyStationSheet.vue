<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBack } from '@/lib/back'
import StationBody from './StationBody.vue'
import StationHeader from './StationHeader.vue'

/**
 * A station of the journey, over the journey tab (#/journey/stop/…): the same
 * header, tabs and boards as on the map, opened on its info.
 */
const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()

const sheet = ref<HTMLElement>()
const close = () => emit('close')

let releaseBack: (() => void) | null = null

watch(
  () => props.open,
  async (open) => {
    releaseBack?.()
    releaseBack = null
    if (!open) return
    releaseBack = onBack(close)
    // focus inside, so Escape works and screen readers land in the dialog
    await nextTick()
    sheet.value?.focus()
  },
  { immediate: true },
)

onBeforeUnmount(() => releaseBack?.())
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div v-if="open" class="backdrop" @click.self="close" @keydown.esc="close">
        <section ref="sheet" class="sheet" role="dialog" aria-modal="true" :aria-label="t('stop.label')" tabindex="-1">
          <StationHeader closable @close="close" />
          <StationBody show-lines />
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(0, 0, 0, 0.35);
}

.sheet {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 520px;
  height: 88%;
  padding: 10px 16px 0;
  padding-bottom: var(--safe-bottom);
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  background: var(--surface);
  box-shadow: var(--shadow-float);
  outline: none;
}

.sheet-enter-active,
.sheet-leave-active {
  transition: background-color 200ms ease;
}

.sheet-enter-active .sheet,
.sheet-leave-active .sheet {
  transition:
    transform 220ms ease,
    opacity 220ms ease;
}

.sheet-enter-from,
.sheet-leave-to {
  background-color: transparent;
}

.sheet-enter-from .sheet,
.sheet-leave-to .sheet {
  transform: translateY(100%);
}

@media (min-width: 768px) {
  .backdrop {
    align-items: center;
    padding: 24px;
  }

  .sheet {
    height: min(760px, 90%);
    border-radius: var(--radius-lg);
  }
}
</style>
