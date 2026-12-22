<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { Loaded } from '@/composables/useGermanyStats'
import Icon from '../Icon.vue'

/** Instead of numbers: still loading, could not be loaded, or (as the slot) nothing to show. */
defineProps<{ source: Loaded<unknown>; empty: boolean }>()
const { t } = useI18n()
</script>

<template>
  <p v-if="source.failed.value" class="card error" role="alert">
    {{ t('germany.failed') }}
    <button type="button" class="link" @click="source.load()">{{ t('profile.retry') }}</button>
  </p>
  <p v-else-if="!source.data.value" class="card busy"><Icon name="spinner" /> {{ t('germany.loading') }}</p>
  <p v-else-if="empty" class="card"><slot>{{ t('germany.none') }}</slot></p>
</template>

<style scoped>
.card {
  margin: 0;
  padding: 14px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--line);
  background: var(--surface);
  font-weight: 500;
  line-height: 1.45;
  color: var(--ink-soft);
}

.busy {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.busy svg {
  width: 22px;
  height: 22px;
  color: var(--ink-mute);
}

.error {
  background: var(--red-soft);
  border-color: color-mix(in srgb, var(--red) 30%, transparent);
  color: var(--red-dark);
  font-size: 14px;
  font-weight: 600;
}

.link {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font-weight: 700;
  text-decoration: underline;
}
</style>
