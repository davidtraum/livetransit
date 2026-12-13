<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PlannerPlace } from '@/composables/usePlanner'
import Icon from './Icon.vue'
import StationPicker from './StationPicker.vue'

/** Station field of the connection search: shows the picked place, a tap opens the picker dialog. */
defineProps<{
  label: string
  /** heading of the picker dialog */
  title: string
  /** offers "Mein Standort" */
  allowMine?: boolean
  /** only stations can be picked, no addresses (via stops) */
  stopsOnly?: boolean
  /** no button to empty the field (the row has its own way to remove it) */
  hideClear?: boolean
}>()
const model = defineModel<PlannerPlace | null>({ required: true })
const { t } = useI18n()

const field = ref<HTMLButtonElement>()
const open = ref(false)

function pick(p: PlannerPlace) {
  model.value = p
  close()
}

function close() {
  open.value = false
  field.value?.focus()
}
</script>

<template>
  <div class="station">
    <button ref="field" class="field" type="button" :aria-label="model ? `${label}: ${model.name}` : label" @click="open = true">
      <span v-if="model" class="value" :class="{ mine: model.mine }">{{ model.name }}</span>
      <span v-else class="placeholder">{{ label }}</span>
    </button>
    <button v-if="model && !hideClear" class="clear" type="button" :aria-label="t('planner.clearField', { field: label })" @click="model = null">
      <Icon name="close" />
    </button>

    <Teleport to="body">
      <StationPicker
        v-if="open"
        :title="title"
        :current="model"
        :allow-mine="allowMine"
        :stops-only="stopsOnly"
        @pick="pick"
        @close="close"
      />
    </Teleport>
  </div>
</template>

<style scoped>
.station {
  display: flex;
  align-items: center;
  min-width: 0;
  height: 62px;
}

.field {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  text-align: left;
  font-size: 17px;
  font-weight: 800;
}

.field:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 2px;
  border-radius: 8px;
}

.value,
.placeholder {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.value.mine {
  color: var(--blue-dark);
}

.placeholder {
  color: var(--ink-mute);
  font-weight: 700;
}

.clear {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border: 0;
  border-radius: 10px;
  background: var(--surface-soft);
  color: var(--ink-soft);
}

.clear svg {
  width: 16px;
  height: 16px;
}
</style>
