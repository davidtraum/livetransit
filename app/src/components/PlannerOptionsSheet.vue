<script setup lang="ts">
import { ALL_MODE_GROUPS, LONG_DISTANCE_MODE_GROUPS } from '@shared/modes'
import { DEFAULT_PLAN_OPTIONS, isDefaultPlanOptions, MAX_TRANSFER_CHOICES, TRANSFER_TIME_CHOICES, type PlanOptions } from '@shared/planOptions'
import type { ModeGroup } from '@shared/types'
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { modeLabel } from '@/i18n'
import { MODE_STYLE } from '@/lib/theme'
import ActionSheet from './ActionSheet.vue'
import Icon from './Icon.vue'

export type PlannerSettings = { modes: ModeGroup[]; options: PlanOptions }

/**
 * Settings of the connection search, in two tabs so neither gets crowded: which vehicles the
 * connections may use (at least one; a switch for local and regional transport only), and the
 * options: changes, time per change, step-free, bicycle.
 */
const props = defineProps<{ open: boolean; modes: ModeGroup[]; options: PlanOptions }>()
const emit = defineEmits<{ close: []; apply: [settings: PlannerSettings] }>()
const { t } = useI18n()
const uid = useId()

type Tab = 'modes' | 'options'
const tab = ref<Tab>('modes')
const picked = ref(new Set<ModeGroup>())
const draft = ref<PlanOptions>({ ...DEFAULT_PLAN_OPTIONS })

// start from the current choice whenever the dialog opens
watch(
  () => props.open,
  (open) => {
    if (!open) return
    tab.value = 'modes'
    picked.value = new Set(props.modes)
    draft.value = { ...props.options }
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

const set = <K extends keyof PlanOptions>(key: K, value: PlanOptions[K]) => (draft.value = { ...draft.value, [key]: value })

/** a dot on a tab that differs from the defaults */
const modesChanged = computed(() => picked.value.size !== ALL_MODE_GROUPS.length)
const optionsChanged = computed(() => !isDefaultPlanOptions(draft.value))

const transfersText = (n: number | null) =>
  n === null ? t('planner.options.transfersAny') : n === 0 ? t('planner.options.transfersNone') : t('planner.options.transfersMax', { n })
const transferTimeText = (min: number) =>
  min === 0 ? t('planner.options.transferTimeNormal') : t('planner.options.transferTimePlus', { n: min })

const apply = () => emit('apply', { modes: ALL_MODE_GROUPS.filter((m) => picked.value.has(m)), options: { ...draft.value } })
const reset = () => emit('apply', { modes: [...ALL_MODE_GROUPS], options: { ...DEFAULT_PLAN_OPTIONS } })

const tabs: { id: Tab; label: string }[] = [
  { id: 'modes', label: 'planner.modes.title' },
  { id: 'options', label: 'planner.options.tab' },
]
</script>

<template>
  <ActionSheet :open="open" :title="t('planner.options.title')" @close="emit('close')">
    <div class="tabs" role="tablist" :aria-label="t('planner.options.title')">
      <button
        v-for="x in tabs"
        :id="`${uid}-tab-${x.id}`"
        :key="x.id"
        class="tab"
        :class="{ active: tab === x.id }"
        type="button"
        role="tab"
        :aria-selected="tab === x.id"
        :aria-controls="`${uid}-panel`"
        @click="tab = x.id"
      >
        {{ t(x.label) }}
        <span v-if="x.id === 'modes' ? modesChanged : optionsChanged" class="changed" aria-hidden="true" />
      </button>
    </div>

    <div :id="`${uid}-panel`" class="panel" role="tabpanel" :aria-labelledby="`${uid}-tab-${tab}`">
      <template v-if="tab === 'modes'">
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
      </template>

      <template v-else>
        <div class="field">
          <span :id="`${uid}-transfers`" class="field-label">{{ t('planner.options.transfers') }}</span>
          <div class="segmented" role="radiogroup" :aria-labelledby="`${uid}-transfers`">
            <button
              v-for="n in MAX_TRANSFER_CHOICES"
              :key="String(n)"
              type="button"
              role="radio"
              :aria-checked="draft.maxTransfers === n"
              :class="{ on: draft.maxTransfers === n }"
              @click="set('maxTransfers', n)"
            >
              {{ transfersText(n) }}
            </button>
          </div>
        </div>

        <div class="field">
          <span :id="`${uid}-time`" class="field-label">{{ t('planner.options.transferTime') }}</span>
          <div class="segmented" role="radiogroup" :aria-labelledby="`${uid}-time`">
            <button
              v-for="min in TRANSFER_TIME_CHOICES"
              :key="min"
              type="button"
              role="radio"
              :aria-checked="draft.transferTime === min"
              :class="{ on: draft.transferTime === min }"
              @click="set('transferTime', min)"
            >
              {{ transferTimeText(min) }}
            </button>
          </div>
        </div>

        <button type="button" role="switch" class="switch-row" :aria-checked="draft.accessible" @click="set('accessible', !draft.accessible)">
          <span class="switch-text">
            <span class="switch-label">{{ t('planner.options.accessible') }}</span>
            <span class="switch-sub">{{ t('planner.options.accessibleHint') }}</span>
          </span>
          <span class="switch" :class="{ on: draft.accessible }" aria-hidden="true" />
        </button>

        <button type="button" role="switch" class="switch-row" :aria-checked="draft.bikes" @click="set('bikes', !draft.bikes)">
          <span class="switch-text">
            <span class="switch-label">{{ t('planner.options.bikes') }}</span>
            <span class="switch-sub">{{ t('planner.options.bikesHint') }}</span>
          </span>
          <span class="switch" :class="{ on: draft.bikes }" aria-hidden="true" />
        </button>
      </template>
    </div>

    <div class="actions">
      <button class="btn" type="button" @click="reset">{{ t('planner.options.reset') }}</button>
      <button class="btn btn-blue" type="button" :disabled="picked.size === 0" @click="apply">{{ t('planner.apply') }}</button>
    </div>
  </ActionSheet>
</template>

<style scoped>
.tabs {
  display: flex;
  gap: 4px;
  padding: 3px;
  border-radius: 14px;
  border: 1px solid var(--line);
  background: var(--surface-soft);
}

.tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  min-height: 40px;
  padding: 0 8px;
  border: 0;
  border-radius: 10px;
  background: none;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink-soft);
}

.tab.active {
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 1px 3px rgba(16, 24, 32, 0.12);
}

.tab:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: 1px;
}

.changed {
  width: 7px;
  height: 7px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--blue);
}

/* both tabs about as tall, so the sheet does not jump when switching */
.panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 330px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-label {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--ink-mute);
}

.segmented {
  display: flex;
  padding: 3px;
  border-radius: 14px;
  background: var(--surface-soft);
  border: 1px solid var(--line);
}

.segmented button {
  flex: 1;
  min-width: 0;
  min-height: 40px;
  padding: 0 4px;
  border: 0;
  border-radius: 10px;
  background: none;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.15;
  color: var(--ink-soft);
}

.segmented button.on {
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 1px 3px rgba(16, 24, 32, 0.12);
}

.segmented button:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: 1px;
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
