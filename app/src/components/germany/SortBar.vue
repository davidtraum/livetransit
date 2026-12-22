<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { Order, SortBy } from '@/lib/germanyStats'

/** Which end of a ranking is on top, and what it goes by. */
defineProps<{ sorts: readonly SortBy[] }>()
const by = defineModel<SortBy>('by', { required: true })
const order = defineModel<Order>('order', { required: true })
const { t } = useI18n()
const ORDERS: readonly Order[] = ['late', 'punctual']
</script>

<template>
  <div class="sort">
    <div class="orders" role="radiogroup" :aria-label="t('germany.order')">
      <button
        v-for="o in ORDERS"
        :key="o"
        class="order"
        :class="{ on: order === o }"
        type="button"
        role="radio"
        :aria-checked="order === o"
        @click="order = o"
      >
        {{ t(`germany.orders.${o}`) }}
      </button>
    </div>
    <label class="by">
      <span>{{ t('germany.sortBy') }}</span>
      <select v-model="by">
        <option v-for="s in sorts" :key="s" :value="s">{{ t(`germany.sorts.${s}`) }}</option>
      </select>
    </label>
  </div>
</template>

<style scoped>
.sort {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}

.orders {
  display: flex;
  flex: 1 1 230px;
  padding: 3px;
  border-radius: var(--radius);
  background: var(--line);
}

.order {
  flex: 1 1 0;
  min-height: 38px;
  padding: 0 10px;
  border: 0;
  border-radius: 9px;
  background: none;
  color: var(--ink-soft);
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
}

.order.on {
  background: var(--surface);
  color: var(--ink);
}

.by {
  display: flex;
  flex: 1 1 200px;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-soft);
}

.by span {
  white-space: nowrap;
}

select {
  flex: 1;
  min-width: 0;
  min-height: 44px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-weight: 600;
}

.order:focus-visible,
select:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: -2px;
}
</style>
