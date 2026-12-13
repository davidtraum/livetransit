<script setup lang="ts">
import type { ModeGroup } from '@shared/types'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { chatUnread } from '@/composables/useChat'
import { checkin, checkinState, checkinStateText, endCheckin } from '@/composables/useCheckin'
import { serverNow } from '@/lib/clock'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'

/** The vehicle you are checked in to: quick access to its trip and how long you have been on board. */
const { t } = useI18n()
const route = useRoute()
const router = useRouter()

const shown = computed(() => {
  const c = checkin.value
  return c && !(route.name === 'trip' && route.params.id === c.tripId) ? c : null
})

const TITLE_KEY: Record<ModeGroup, string> = {
  longdistance: 'myTrip.train',
  regional: 'myTrip.train',
  suburban: 'myTrip.suburban',
  subway: 'myTrip.subway',
  monorail: 'myTrip.monorail',
  tram: 'myTrip.tram',
  bus: 'myTrip.bus',
  coach: 'myTrip.bus',
}

const now = ref(serverNow())
let timer: ReturnType<typeof setInterval> | undefined
watch(
  shown,
  (c) => {
    clearInterval(timer)
    timer = undefined
    if (!c) return
    now.value = serverNow()
    timer = setInterval(() => (now.value = serverNow()), 1000)
  },
  { immediate: true },
)
onBeforeUnmount(() => clearInterval(timer))

/** "4:07", "1:02:33" */
const elapsed = computed(() => {
  if (!shown.value) return ''
  const s = Math.max(0, Math.floor(now.value - shown.value.startedAt))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
})

function open() {
  if (shown.value) void router.push({ name: 'trip', params: { id: shown.value.tripId } })
}

const chatLabel = computed(() =>
  chatUnread.value ? `${t('chat.openTitle')} (${t('chat.unread', chatUnread.value)})` : t('chat.openTitle'),
)
</script>

<template>
  <div v-if="shown" class="badge" :class="checkinState">
    <button class="open" type="button" :title="t('myTrip.open')" @click="open">
      <LineBadge :mode="shown.mode" :line="shown.line" size="sm" />
      <span class="text">
        <b>{{ t(TITLE_KEY[shown.mode]) }}<template v-if="shown.headsign"> · {{ shown.headsign }}</template></b>
        <span class="state"><span class="beacon" />{{ checkinStateText(checkinState) }}</span>
      </span>
      <span class="timer" :title="t('myTrip.since')">
        <Icon name="clock" />
        {{ elapsed }}
      </span>
    </button>
    <button
      v-if="route.name !== 'chat'"
      class="chat"
      type="button"
      :aria-label="chatLabel"
      :title="t('chat.openTitle')"
      @click="router.push({ name: 'chat' })"
    >
      <Icon name="chat" />
      <span v-if="chatUnread" class="unread">{{ chatUnread > 9 ? '9+' : chatUnread }}</span>
    </button>
    <button class="end" type="button" :aria-label="t('trip.checkOut')" :title="t('trip.checkOut')" @click="endCheckin('user')">
      <Icon name="close" />
    </button>
  </div>
</template>

<style scoped>
.badge {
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
  gap: 10px;
  min-width: 0;
  padding: 6px 12px 6px 8px;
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
  font-size: 14px;
  font-weight: 900;
  color: var(--ink);
}

.text b,
.state {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.state {
  display: flex;
  align-items: center;
  gap: 6px;
}

.timer {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  padding: 4px 9px;
  border-radius: 999px;
  background: var(--surface-soft);
  border: 2px solid var(--line);
  font-size: 13px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}

.timer svg {
  width: 14px;
  height: 14px;
}

.beacon {
  position: relative;
  width: 8px;
  height: 8px;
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
.inaccurate .beacon,
.no-gps .beacon {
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

.chat {
  position: relative;
  display: grid;
  place-items: center;
  width: 44px;
  flex-shrink: 0;
  border: 0;
  border-left: 2px solid var(--line);
  background: none;
  color: var(--blue-dark);
}

.chat svg {
  width: 20px;
  height: 20px;
}

.unread {
  position: absolute;
  top: 2px;
  right: 2px;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  border-radius: 999px;
  border: 2px solid var(--surface);
  background: var(--red);
  color: #fff;
  font-size: 10px;
  font-weight: 900;
  line-height: 14px;
  text-align: center;
}

.end {
  display: grid;
  place-items: center;
  width: 42px;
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
