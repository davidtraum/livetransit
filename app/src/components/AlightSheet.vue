<script setup lang="ts">
import type { ModeGroup, TripStop } from '@shared/types'
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBack } from '@/lib/back'
import { formatTime } from '@/lib/clock'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'

/** Action sheet of the check-in: asks where you get off (a centered panel on wide screens). */
const props = defineProps<{
  open: boolean
  mode: ModeGroup
  line: string
  /** stops still ahead of the vehicle, with their index in the trip */
  options: { stop: TripStop; index: number }[]
  /** line of a running check-in on another vehicle, which this one replaces */
  otherLine?: string | null
  /** indexes of stops that belong to the journey you are on ("Fahrt" tab) */
  suggested?: number[]
}>()
const emit = defineEmits<{ pick: [index: number]; close: [] }>()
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
        <section ref="sheet" class="sheet" role="dialog" aria-modal="true" aria-labelledby="alight-title" tabindex="-1">
          <header>
            <LineBadge :mode="mode" :line="line" size="sm" />
            <h2 id="alight-title">{{ t('trip.whereAlight') }}</h2>
            <button class="close" type="button" :aria-label="t('common.close')" @click="close"><Icon name="close" /></button>
          </header>

          <p class="hint">{{ t('trip.pickHint') }}</p>
          <p v-if="otherLine" class="warn">{{ t('trip.otherCheckin', { line: otherLine }) }}</p>

          <ol v-if="options.length" class="list" :aria-label="t('trip.pickAlight')">
            <li v-for="o in options" :key="`${o.index}-${o.stop.id}`">
              <button class="row" type="button" @click="emit('pick', o.index)">
                <span class="row-text">
                  <span class="stop-name">{{ o.stop.name }}</span>
                  <span v-if="o.stop.track || suggested?.includes(o.index)" class="track">
                    <span v-if="suggested?.includes(o.index)" class="ours">{{ t('current.yourJourney') }}</span>
                    <template v-if="o.stop.track">{{ t('common.track', { track: o.stop.track }) }}</template>
                  </span>
                </span>
                <span class="time">{{ formatTime(o.stop.arr ?? o.stop.scheduledArr ?? o.stop.dep) }}</span>
                <Icon name="chevron" class="chev" />
              </button>
            </li>
          </ol>
          <p v-else class="info">{{ t('trip.noStopsAhead') }}</p>

          <button class="btn cancel" type="button" @click="close">{{ t('common.cancel') }}</button>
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
  max-width: 480px;
  max-height: 85%;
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
  margin-bottom: 8px;
}

h2 {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 19px;
  font-weight: 700;
  color: var(--ink);
}

.close {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 50%;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--ink-soft);
}

.close svg {
  width: 16px;
  height: 16px;
}

.hint {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ink-soft);
}

.warn {
  margin: 0 0 10px;
  padding: 8px 10px;
  border-radius: 12px;
  background: var(--red-soft);
  color: var(--red-dark);
  font-size: 13px;
  font-weight: 600;
}

.info {
  margin: 12px 0 8px;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-soft);
}

.list {
  flex: 1 1 auto;
  min-height: 0;
  margin: 0 -16px;
  padding: 0 16px;
  list-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}

.list li + li {
  border-top: 1px solid var(--line);
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 54px;
  padding: 8px 2px;
  border: 0;
  background: none;
  color: inherit;
  text-align: left;
}

.row:hover,
.row:focus-visible {
  background: var(--surface-soft);
  outline: none;
}

.row-text {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.stop-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 600;
}

.track {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-soft);
}

.ours {
  margin-right: 6px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--blue-soft);
  color: var(--blue-dark);
  font-weight: 700;
}

.time {
  flex-shrink: 0;
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.chev {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

.cancel {
  margin-top: 12px;
  flex-shrink: 0;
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
    max-height: min(680px, 84vh);
    border-radius: var(--radius-lg);
  }

  .sheet-enter-from .sheet,
  .sheet-leave-to .sheet {
    transform: translateY(24px);
    opacity: 0;
  }
}
</style>
