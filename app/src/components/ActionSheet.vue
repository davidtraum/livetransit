<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBack } from '@/lib/back'
import Icon from './Icon.vue'

/** Small dialog from the bottom (a centered panel on wide screens): a title, some text, a few actions. */
const props = defineProps<{ open: boolean; title: string }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()

const sheet = ref<HTMLElement>()
const titleId = useId()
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
        <section ref="sheet" class="sheet" role="dialog" aria-modal="true" :aria-labelledby="titleId" tabindex="-1">
          <header>
            <h2 :id="titleId">{{ title }}</h2>
            <button class="close" type="button" :aria-label="t('common.close')" @click="close"><Icon name="close" /></button>
          </header>
          <slot />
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
  gap: 10px;
  width: 100%;
  max-width: 440px;
  max-height: 85%;
  overflow-y: auto;
  padding: 18px 16px calc(16px + var(--safe-bottom));
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  background: var(--surface);
  box-shadow: var(--shadow-float);
  outline: none;
}

header {
  display: flex;
  align-items: center;
  gap: 10px;
}

h2 {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 19px;
  font-weight: 900;
  color: var(--ink);
}

.close {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 50%;
  border: 2px solid var(--line);
  background: var(--surface);
  color: var(--ink-soft);
}

.close svg {
  width: 16px;
  height: 16px;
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
    border-radius: var(--radius-lg);
  }

  .sheet-enter-from .sheet,
  .sheet-leave-to .sheet {
    transform: translateY(24px);
    opacity: 0;
  }
}
</style>
