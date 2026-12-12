<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import Icon from './Icon.vue'

/** Main navigation: bottom tab bar on phones, top toolbar on tablets & desktop. */
const { t } = useI18n()
const route = useRoute()
const router = useRouter()

const onMap = computed(() => route.name === 'home' || route.name === 'trip' || route.name === 'stop')

// coming back to the map restores the selected vehicle
const lastMapPath = ref('/')
watch(
  () => route.fullPath,
  (p) => onMap.value && (lastMapPath.value = p),
  { immediate: true },
)

const tabs = computed(() => [
  { id: 'map', label: t('nav.map'), icon: 'map' as const, active: onMap.value, to: lastMapPath.value },
  {
    id: 'planner',
    label: t('nav.planner'),
    icon: 'route' as const,
    active: route.name === 'planner',
    to: '/verbindungen',
  },
])

function go(to: string, active: boolean) {
  if (!active) void router.push(to)
}
</script>

<template>
  <nav class="nav" :aria-label="t('nav.main')">
    <span class="brand">livetransit</span>
    <div class="tabs" role="tablist">
      <button
        v-for="t in tabs"
        :key="t.id"
        class="tab"
        :class="{ active: t.active }"
        type="button"
        role="tab"
        :aria-selected="t.active"
        @click="go(t.to, t.active)"
      >
        <Icon :name="t.icon" />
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
  border-top: 2px solid var(--line);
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

.tab {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 40px;
  padding: 4px 0;
  border: 2px solid transparent;
  border-radius: var(--radius);
  background: none;
  color: var(--ink-mute);
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  transition:
    color 120ms ease,
    background 120ms ease;
}

.tab svg {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

.tab.active {
  color: var(--blue);
  background: var(--blue-soft);
  border-color: color-mix(in srgb, var(--blue) 35%, transparent);
}

.tab:focus-visible {
  outline: 3px solid var(--blue-soft);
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
    border-bottom: 2px solid var(--line);
  }

  .brand {
    display: block;
    color: var(--green);
    font-size: 22px;
    font-weight: 900;
    letter-spacing: -0.01em;
  }

  .tab {
    flex: none;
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
