<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { checkin, CHECKIN_STATE_TEXT, checkinState, endCheckin } from '@/composables/useCheckin'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'

/** Running GPS check-in, visible anywhere on the map; the trip's own sheet shows it in detail. */
const route = useRoute()
const router = useRouter()

const shown = computed(() => {
  const c = checkin.value
  return c && !(route.name === 'trip' && route.params.id === c.tripId) ? c : null
})

function open() {
  if (shown.value) void router.push({ name: 'trip', params: { id: shown.value.tripId } })
}
</script>

<template>
  <div v-if="shown" class="banner" :class="checkinState">
    <button class="open" type="button" title="Fahrt öffnen" @click="open">
      <span class="beacon" />
      <LineBadge :mode="shown.mode" :line="shown.line" size="sm" />
      <span class="text">
        <b>{{ CHECKIN_STATE_TEXT[checkinState] }}</b>
        <span>Ausstieg {{ shown.alightName }}</span>
      </span>
    </button>
    <button class="end" type="button" aria-label="Auschecken" title="Auschecken" @click="endCheckin('user')">
      <Icon name="close" />
    </button>
  </div>
</template>

<style scoped>
.banner {
  display: inline-flex;
  align-items: stretch;
  max-width: 100%;
  border-radius: 999px;
  border: 2px solid var(--line);
  border-bottom-width: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-float);
  pointer-events: auto;
}

.open {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 6px 4px 6px 12px;
  border: 0;
  background: none;
  color: inherit;
  text-align: left;
}

.text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.2;
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-soft);
}

.text b {
  font-size: 13px;
  font-weight: 900;
  color: var(--ink);
}

.text b,
.text span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.beacon {
  position: relative;
  width: 10px;
  height: 10px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--ink-mute);
}

.sharing .beacon {
  background: var(--green);
}

.sharing .beacon::after {
  content: '';
  position: absolute;
  inset: -4px;
  border-radius: 50%;
  border: 2px solid var(--green);
  animation: ripple 1.8s ease-out infinite;
}

.off-route .beacon,
.inaccurate .beacon {
  background: var(--red);
}

@keyframes ripple {
  from {
    transform: scale(0.6);
    opacity: 0.7;
  }
  to {
    transform: scale(1.4);
    opacity: 0;
  }
}

.end {
  display: grid;
  place-items: center;
  width: 40px;
  flex-shrink: 0;
  border: 0;
  border-left: 2px solid var(--line);
  border-radius: 0 999px 999px 0;
  background: none;
  color: var(--ink-soft);
}

.end svg {
  width: 16px;
  height: 16px;
}
</style>
