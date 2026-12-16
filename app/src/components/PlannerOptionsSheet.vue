<script setup lang="ts">
import { ALL_MODE_GROUPS, LONG_DISTANCE_MODE_GROUPS } from '@shared/modes'
import type { ModeGroup } from '@shared/types'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { modeLabel } from '@/i18n'
import { MODE_STYLE } from '@/lib/theme'
import ActionSheet from './ActionSheet.vue'
import Icon from './Icon.vue'

export type PlannerOptions = { modes: ModeGroup[]; bikes: boolean }

/**
 * Settings of the connection search: which vehicles the connections may use (at least one;
 * a switch for local and regional transport only) and whether a bicycle comes along.
 */
const props = defineProps<{ open: boolean; modes: ModeGroup[]; bikes: boolean }>()
const emit = defineEmits<{ close: []; apply: [options: PlannerOptions] }>()
const { t } = useI18n()

const picked = ref(new Set<ModeGroup>())
const bikesOn = ref(false)

// start from the current choice whenever the dialog opens
watch(
  () => props.open,
  (open) => {
    if (!open) return
    picked.value = new Set(props.modes)
    bikesOn.value = props.bikes
  },
  { immediate: true },
)

function toggle(m: ModeGroup) {
  const next = new Set(picked.value)
  if (next.has(m)) next.delete(m)
  else next.add(m)
  picked.value = next
}

/** on while no long-distance vehicle is picked; switching it off brings them back */
const regionalOnly = computed(() => LONG_DISTANCE_MODE_GROUPS.every((m) => !picked.value.has(m)))

function toggleRegionalOnly() {
  const next = new Set(picked.value)
  const on = !regionalOnly.value
  for (const m of LONG_DISTANCE_MODE_GROUPS) {
    if (on) next.delete(m)
    else next.add(m)
  }
  picked.value = next
}

const apply = () => emit('apply', { modes: ALL_MODE_GROUPS.filter((m) => picked.value.has(m)), bikes: bikesOn.value })
const reset = () => emit('apply', { modes: [...ALL_MODE_GROUPS], bikes: false })
</script>

<template>
  <ActionSheet :open="open" :title="t('planner.options.title')" @close="emit('close')">
    <section class="group">
      <h3>{{ t('planner.modes.title') }}</h3>
      <button type="button" role="switch" class="switch-row" :aria-checked="regionalOnly" @click="toggleRegionalOnly">
        <span class="switch-text">
          <span class="switch-label">{{ t('planner.modes.regionalOnly') }}</span>
          <span class="switch-sub">{{ t('planner.modes.regionalOnlyHint') }}</span>
        </span>
        <span class="switch" :class="{ on: regionalOnly }" aria-hidden="true" />
      </button>
      <div class="modes" role="group" :aria-label="t('planner.modes.title')">
        <button
          v-for="m in ALL_MODE_GROUPS"
          :key="m"
          type="button"
          role="checkbox"
          class="mode"
          :class="{ off: !picked.has(m) }"
          :aria-checked="picked.has(m)"
          :style="{ '--c': MODE_STYLE[m].color }"
          @click="toggle(m)"
        >
          <span class="swatch" aria-hidden="true" />
          <span class="name">{{ modeLabel(m) }}</span>
          <span class="tick" aria-hidden="true"><Icon name="check" /></span>
        </button>
      </div>
      <p v-if="picked.size === 0" class="hint">{{ t('planner.modes.none') }}</p>
    </section>

    <section class="group">
      <h3>{{ t('planner.options.more') }}</h3>
      <button type="button" role="switch" class="switch-row" :aria-checked="bikesOn" @click="bikesOn = !bikesOn">
        <span class="switch-text">
          <span class="switch-label">{{ t('planner.options.bikes') }}</span>
          <span class="switch-sub">{{ t('planner.options.bikesHint') }}</span>
        </span>
        <span class="switch" :class="{ on: bikesOn }" aria-hidden="true" />
      </button>
    </section>

    <div class="actions">
      <button class="btn" type="button" @click="reset">{{ t('planner.options.reset') }}</button>
      <button class="btn btn-blue" type="button" :disabled="picked.size === 0" @click="apply">{{ t('planner.apply') }}</button>
    </div>
  </ActionSheet>
</template>

<style scoped>
.group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.group + .group {
  margin-top: 6px;
}

.group h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--ink-mute);
}

.switch-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 52px;
  padding: 8px 12px;
  border-radius: 14px;
  border: 1px solid var(--line);
  background: var(--surface);
  text-align: left;
  color: var(--ink);
}

.switch-row:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: 2px;
}

.switch-text {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.switch-label {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.2;
}

.switch-sub {
  font-size: 13px;
  line-height: 1.3;
  color: var(--ink-mute);
}

.switch {
  position: relative;
  width: 42px;
  height: 26px;
  flex-shrink: 0;
  border-radius: 13px;
  background: var(--line-dark);
  transition: background 150ms ease;
}

.switch::after {
  content: '';
  position: absolute;
  top: 3px;
  left: 3px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  transition: transform 150ms ease;
}

.switch.on {
  background: var(--blue);
}

.switch.on::after {
  transform: translateX(16px);
}

.modes {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.mode {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 46px;
  min-width: 0;
  padding: 6px 10px;
  border-radius: 14px;
  border: 1px solid var(--line);
  background: var(--surface);
  text-align: left;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
  transition: opacity 120ms ease;
}

.mode:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: 2px;
}

.swatch {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  border-radius: 4px;
  background: var(--c);
}

.name {
  flex: 1;
  min-width: 0;
  line-height: 1.2;
  overflow-wrap: anywhere;
}

.tick {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  border-radius: 6px;
  background: var(--blue);
  color: #fff;
}

.tick svg {
  width: 14px;
  height: 14px;
}

.mode.off {
  color: var(--ink-mute);
}

.mode.off .swatch {
  background: var(--line-dark);
}

.mode.off .tick {
  background: none;
  border: 1.5px solid var(--line-dark);
}

.mode.off .tick svg {
  visibility: hidden;
}

.hint {
  margin: 0;
  font-size: 14px;
  color: var(--ink-mute);
}

.actions {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}

.actions .btn {
  flex: 1;
}
</style>
