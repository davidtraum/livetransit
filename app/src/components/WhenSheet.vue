<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { serverNow } from '@/lib/clock'
import ActionSheet from './ActionSheet.vue'

/** Dialog for the planner's time: departure or arrival, date and time, or "now". */
const props = defineProps<{ open: boolean; arriveBy: boolean; when: number | null }>()
const emit = defineEmits<{ close: []; apply: [value: { arriveBy: boolean; when: number | null }] }>()
const { t } = useI18n()

const pad = (n: number) => String(n).padStart(2, '0')

const draftArriveBy = ref(false)
const date = ref('')
const time = ref('')

// start from the current choice whenever the dialog opens ("now" shows the current time)
watch(
  () => props.open,
  (open) => {
    if (!open) return
    draftArriveBy.value = props.arriveBy
    const d = new Date((props.when ?? serverNow()) * 1000)
    date.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    time.value = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  },
  { immediate: true },
)

function apply() {
  const ms = new Date(`${date.value}T${time.value}`).getTime() // no offset in the string = local time
  emit('apply', { arriveBy: draftArriveBy.value, when: Number.isFinite(ms) ? Math.floor(ms / 1000) : null })
}

function applyNow() {
  emit('apply', { arriveBy: draftArriveBy.value, when: null })
}
</script>

<template>
  <ActionSheet :open="open" :title="t('planner.whenTitle')" @close="emit('close')">
    <div class="segmented" role="radiogroup" :aria-label="t('planner.timeMode')">
      <button type="button" role="radio" :aria-checked="!draftArriveBy" :class="{ on: !draftArriveBy }" @click="draftArriveBy = false">
        {{ t('planner.departure') }}
      </button>
      <button type="button" role="radio" :aria-checked="draftArriveBy" :class="{ on: draftArriveBy }" @click="draftArriveBy = true">
        {{ t('planner.arrival') }}
      </button>
    </div>

    <div class="fields">
      <label class="field">
        <span>{{ t('planner.date') }}</span>
        <input v-model="date" type="date" required />
      </label>
      <label class="field">
        <span>{{ t('planner.time') }}</span>
        <input v-model="time" type="time" required />
      </label>
    </div>

    <div class="actions">
      <button class="btn" type="button" @click="applyNow">{{ t('planner.now') }}</button>
      <button class="btn btn-blue" type="button" :disabled="!date || !time" @click="apply">{{ t('planner.apply') }}</button>
    </div>
  </ActionSheet>
</template>

<style scoped>
.segmented {
  display: flex;
  padding: 3px;
  border-radius: 14px;
  background: var(--surface-soft);
  border: 1px solid var(--line);
}

.segmented button {
  flex: 1;
  min-height: 40px;
  padding: 0 12px;
  border: 0;
  border-radius: 10px;
  background: none;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink-soft);
}

.segmented button.on {
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 1px 3px rgba(16, 24, 32, 0.12);
}

.fields {
  display: flex;
  gap: 8px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
  padding: 8px 12px;
  border-radius: 14px;
  border: 1px solid var(--line);
  background: var(--surface);
}

.field:focus-within {
  border-color: var(--blue);
}

.field span {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-mute);
}

.field input {
  width: 100%;
  min-width: 0;
  min-height: 28px;
  border: 0;
  outline: 0;
  padding: 0;
  background: transparent;
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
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
