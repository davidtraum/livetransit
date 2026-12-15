<script setup lang="ts">
import { ALL_MODE_GROUPS } from '@shared/modes'
import type { ModeGroup } from '@shared/types'
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { modeLabel } from '@/i18n'
import { MODE_STYLE } from '@/lib/theme'
import ActionSheet from './ActionSheet.vue'
import Icon from './Icon.vue'

/** Dialog for the planner's vehicles: which ones the connections may use (at least one). */
const props = defineProps<{ open: boolean; modes: ModeGroup[] }>()
const emit = defineEmits<{ close: []; apply: [modes: ModeGroup[]] }>()
const { t } = useI18n()

const picked = ref(new Set<ModeGroup>())

// start from the current choice whenever the dialog opens
watch(
  () => props.open,
  (open) => {
    if (open) picked.value = new Set(props.modes)
  },
  { immediate: true },
)

function toggle(m: ModeGroup) {
  const next = new Set(picked.value)
  if (next.has(m)) next.delete(m)
  else next.add(m)
  picked.value = next
}

const apply = () => emit('apply', ALL_MODE_GROUPS.filter((m) => picked.value.has(m)))
const applyAll = () => emit('apply', [...ALL_MODE_GROUPS])
</script>

<template>
  <ActionSheet :open="open" :title="t('planner.modes.title')" @close="emit('close')">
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

    <div class="actions">
      <button class="btn" type="button" @click="applyAll">{{ t('planner.modes.all') }}</button>
      <button class="btn btn-blue" type="button" :disabled="picked.size === 0" @click="apply">{{ t('planner.apply') }}</button>
    </div>
  </ActionSheet>
</template>

<style scoped>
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
