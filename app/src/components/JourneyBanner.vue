<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { checkin } from '@/composables/useCheckin'
import {
  activeJourney,
  followCheckin,
  issueText,
  journeyArrival,
  journeyPos,
  journeyProblems,
  journeyRealtime,
} from '@/composables/useJourney'
import { toast } from '@/composables/useToast'
import { modeLabel } from '@/i18n'
import { formatTime } from '@/lib/clock'
import Icon from './Icon.vue'
import LineBadge from './LineBadge.vue'

/**
 * On top of the planner, which shares its tab with the journey: the journey you are on, a tap
 * away, with where to, when and how it goes. With none, the vehicle you are checked in to, to
 * follow as the journey.
 */
const { t } = useI18n()
const router = useRouter()

const a = activeJourney

/** how it goes, in one line: the worst problem first; nothing to tell by the timetable alone */
const status = computed(() => {
  const top = journeyProblems.value[0]
  if (top) return { cls: top.severity, text: issueText(top) }
  if (journeyPos.value?.kind === 'end' && !a.value?.incomplete) return { cls: 'ok', text: t('current.arrived') }
  return journeyRealtime.value ? { cls: 'ok', text: t('current.ok') } : null
})

const arrival = computed(() => {
  const arr = journeyArrival.value
  if (!arr) return null
  return { time: formatTime(arr.time), late: journeyRealtime.value && Math.round((arr.time - arr.scheduled) / 60) >= 1 }
})

function open() {
  void router.push({ name: 'journey' })
}

const loading = ref(false)

async function follow() {
  const c = checkin.value
  if (!c || loading.value) return
  loading.value = true
  const ok = await followCheckin(c)
  loading.value = false
  if (ok) open()
  else toast(t('current.followFailed'))
}
</script>

<template>
  <button v-if="a" class="banner" type="button" @click="open">
    <span class="icon" :class="status?.cls"><Icon name="journey" /></span>
    <span class="text">
      <span class="label">{{ t('planner.journey') }}</span>
      <b class="place">{{ t('current.heading', { place: a.toLabel }) }}</b>
      <span v-if="arrival || status" class="sub">
        <span v-if="arrival" :class="{ late: arrival.late }">{{ t('current.arrival', { time: arrival.time }) }}</span>
        <template v-if="arrival && status"> · </template>
        <span v-if="status" class="status" :class="status.cls">{{ status.text }}</span>
      </span>
    </span>
    <Icon name="chevron" class="chev" />
  </button>

  <button v-else-if="checkin" class="banner" type="button" :disabled="loading" @click="follow">
    <LineBadge :mode="checkin.mode" :line="checkin.line" size="sm" />
    <span class="text">
      <b class="place">{{ checkin.headsign ? `→ ${checkin.headsign}` : modeLabel(checkin.mode) }}</b>
      <span class="sub">{{ t('current.checkedIn', { stop: checkin.alightName }) }}</span>
    </span>
    <span class="action">
      <Icon v-if="loading" name="spinner" />
      {{ t('current.followCheckin') }}
    </span>
  </button>
</template>

<style scoped>
.banner {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  margin-bottom: 12px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--surface);
  text-align: left;
}

.banner:hover {
  background: var(--surface-soft);
}

.banner:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: 2px;
}

/* tinted like the status: green, orange or red; grey by the timetable alone */
.icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border-radius: 14px;
  background: var(--surface-soft);
  color: var(--ink-soft);
}

.icon svg {
  width: 24px;
  height: 24px;
}

.icon.ok {
  background: var(--green-soft);
  color: var(--green-dark);
}

.icon.warning {
  background: var(--orange-soft);
  color: var(--orange-dark);
}

.icon.problem {
  background: var(--red-soft);
  color: var(--red-dark);
}

.text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
  min-width: 0;
}

.text > * {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.label {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--ink-mute);
}

.place {
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
}

.sub {
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-soft);
}

.late {
  color: var(--red);
}

.status {
  font-weight: 600;
}

.status.ok {
  color: var(--green-dark);
}

.status.warning {
  color: var(--orange-dark);
}

.status.problem {
  color: var(--red-dark);
}

.chev {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  color: var(--ink-mute);
}

.action {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 700;
  color: var(--green-dark);
}

.action svg {
  width: 16px;
  height: 16px;
}
</style>
