<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { account } from '@/composables/useAccount'
import { activeJourney, journeyBroken } from '@/composables/useJourney'
import { TAB_PATH, tabOf } from '@/lib/tabs'
import Avatar from './Avatar.vue'
import Icon from './Icon.vue'

/** Main navigation: bottom tab bar on phones, top toolbar on tablets & desktop. */
const { t } = useI18n()
const route = useRoute()
const router = useRouter()

const tab = computed(() => tabOf(route.name))
const onMap = computed(() => tab.value === 'map')

// coming back to the map restores the selected vehicle
const lastMapPath = ref('/')
watch(
  () => route.fullPath,
  (p) => onMap.value && (lastMapPath.value = p),
  { immediate: true },
)

// the journey tab: the journey you are on, else the planner to pick one
const journeyPage = computed(() => (activeJourney.value ? 'journey' : 'planner'))

const tabs = computed(() => [
  { id: 'map', label: t('nav.map'), icon: 'map' as const, active: onMap.value, here: onMap.value, to: lastMapPath.value },
  {
    id: 'journey',
    label: t('nav.journey'),
    icon: 'route' as const,
    // the planner and the journey on the map belong to it; the tab leads to the journey while there is one
    active: tab.value === 'journey',
    here: route.name === journeyPage.value,
    to: journeyPage.value === 'journey' ? TAB_PATH.journey : '/connections',
  },
  { id: 'germany', label: t('nav.stats'), icon: 'stats' as const, active: tab.value === 'germany', here: tab.value === 'germany', to: TAB_PATH.germany },
  {
    id: 'profile',
    label: t('nav.profile'),
    icon: 'person' as const,
    // the statistics and the rides belong to the profile; the tab leads back to it
    active: tab.value === 'profile',
    here: route.name === 'profile',
    to: TAB_PATH.profile,
  },
])

function go(to: string, here: boolean) {
  if (!here) void router.push(to)
}
</script>

<template>
  <nav class="nav" :aria-label="t('nav.main')">
    <span class="brand">Bahnpilot</span>
    <div class="tabs" role="tablist">
      <button
        v-for="t in tabs"
        :key="t.id"
        class="tab"
        :class="{ active: t.active }"
        type="button"
        role="tab"
        :aria-selected="t.active"
        @click="go(t.to, t.here)"
      >
        <Avatar
          v-if="t.id === 'profile' && account"
          class="tab-avatar"
          :picture="account.profile.picture"
          :name="account.profile.name"
          :size="22"
        />
        <span v-else class="tab-icon">
          <Icon :name="t.icon" />
          <!-- a journey is on; red when something on it goes wrong -->
          <span v-if="t.id === 'journey' && activeJourney" class="dot" :class="{ broken: journeyBroken }" />
        </span>
        <span class="label">{{ t.label }}</span>
      </button>
    </div>
  </nav>
</template>

<style scoped>
/* ---- phones: tab bar at the bottom ---- */
.nav {
  position: relative;
  z-index: 50;
  flex: none;
  background: var(--surface);
  border-top: 1px solid var(--line);
  padding: 5px calc(var(--safe-right) + 8px) calc(var(--safe-bottom) + 5px)
    calc(var(--safe-left) + 8px);
}

.brand {
  display: none;
}

.tabs {
  display: flex;
  gap: 8px;
}

/* on a phone: icon above the label; a long label gets more room */
.tab {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 48px;
  padding: 4px 2px;
  border: 0;
  border-radius: var(--radius);
  background: none;
  color: var(--ink-mute);
  font-size: 11.5px;
  font-weight: 500;
  transition:
    color 120ms ease,
    background 120ms ease;
}

.tab svg {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

.tab-icon {
  position: relative;
  display: grid;
}

.dot {
  position: absolute;
  top: -2px;
  right: -4px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  border: 2px solid var(--surface);
  background: var(--green);
}

.dot.broken {
  background: var(--red);
}

.label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tab-avatar {
  box-shadow: 0 0 0 2px currentColor;
}

.tab.active {
  color: var(--ink);
  background: var(--surface-soft);
}

.tab:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--blue) 45%, transparent);
  outline-offset: 2px;
}

/* ---- tablets & desktop: toolbar at the top ---- */
@media (min-width: 768px) {
  .nav {
    order: -1;
    display: flex;
    align-items: center;
    gap: 24px;
    height: calc(var(--safe-top) + 64px);
    padding: var(--safe-top) calc(var(--safe-right) + 16px) 0 calc(var(--safe-left) + 20px);
    border-top: 0;
    border-bottom: 1px solid var(--line);
  }

  .brand {
    display: block;
    color: var(--ink);
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }

  .tab {
    flex: none;
    flex-direction: row;
    min-height: 0;
    gap: 8px;
    padding: 8px 16px;
    font-size: 14px;
  }

  .tab svg {
    width: 22px;
    height: 22px;
  }

  .tab:not(.active):hover {
    color: var(--ink-soft);
    background: var(--surface-soft);
  }
}
</style>
