<script setup lang="ts">
import type { RideRecord } from '@shared/types'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import DelayChip from '@/components/DelayChip.vue'
import Icon from '@/components/Icon.vue'
import LineBadge from '@/components/LineBadge.vue'
import { formatDistance, formatNumber, intlLocale } from '@/i18n'
import { formatDuration, formatTime } from '@/lib/clock'

/** One ride of the history: line, where from and to, when, how long, how far, how late. */
const props = defineProps<{
  ride: RideRecord
  /** put the date before the times (lists that are not grouped by day): weekday and day, or with the month */
  date?: 'day' | 'full'
  /** offer to delete the ride (finished rides only) */
  deletable?: boolean
}>()
const emit = defineEmits<{ delete: [] }>()

const { t } = useI18n()

/** Counted like the points: only whole minutes. */
const wholeMinutes = (seconds: number) => Math.floor(seconds / 60) * 60

const dateText = computed(() =>
  props.date
    ? new Date(props.ride.startedAt * 1000).toLocaleDateString(intlLocale(), {
        weekday: 'short',
        day: 'numeric',
        ...(props.date === 'full' ? { month: 'short' } : {}),
      })
    : null,
)
</script>

<template>
  <li class="ride">
    <LineBadge :mode="ride.mode" :line="ride.line" size="sm" />
    <div class="text">
      <span class="title">
        <template v-if="ride.from && ride.to">{{ ride.from }} → {{ ride.to }}</template>
        <template v-else-if="ride.headsign">→ {{ ride.headsign }}</template>
        <template v-else>{{ ride.line }}</template>
      </span>
      <span class="meta">
        <span class="part"><template v-if="dateText">{{ dateText }}, </template>{{ formatTime(ride.startedAt) }}–{{ formatTime(ride.endedAt) }}</span>
        <span class="part">· {{ formatDuration(wholeMinutes(ride.seconds)) }}</span>
        <span v-if="ride.meters" class="part">· {{ formatDistance(ride.meters) }}</span>
        <span v-if="ride.active" class="live">{{ t('profile.rideActive') }}</span>
        <span v-if="ride.arrDelay !== null" class="delay">
          <span class="visually-hidden">{{ t('stats.arrival') }}</span>
          <DelayChip :delay="ride.arrDelay" still />
        </span>
      </span>
    </div>
    <!-- only "+15" to see; read out in full -->
    <span class="points">
      <span aria-hidden="true">{{ t('profile.ridePoints', { n: formatNumber(ride.points) }) }}</span>
      <span class="visually-hidden">{{ t('profile.points', { n: formatNumber(ride.points) }, ride.points) }}</span>
    </span>
    <button
      v-if="deletable && !ride.active"
      class="delete"
      type="button"
      :aria-label="t('rides.delete')"
      :title="t('rides.delete')"
      @click="emit('delete')"
    >
      <Icon name="trash" />
    </button>
  </li>
</template>

<style scoped>
.ride {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 14px;
}

.ride + .ride {
  border-top: 1px solid var(--line);
}

.text {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.title {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow-wrap: anywhere;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.3;
}

.meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 5px;
  font-size: 13px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--ink-soft);
}

.part {
  white-space: nowrap;
}

.live {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--green-soft);
  color: var(--green-dark);
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
}

.delay :deep(.chip) {
  padding: 1px 7px;
  font-size: 12px;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.points {
  flex-shrink: 0;
  padding: 3px 9px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--yellow) 22%, transparent);
  color: var(--yellow-dark);
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
}

.delete {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  margin: -6px -8px -6px -4px;
  border: 0;
  border-radius: 12px;
  background: none;
  color: var(--ink-mute);
  cursor: pointer;
}

.delete:hover,
.delete:focus-visible {
  background: var(--red-soft);
  color: var(--red-dark);
}

.delete svg {
  width: 18px;
  height: 18px;
}
</style>
