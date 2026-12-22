<script setup lang="ts">
import { App as CapApp } from '@capacitor/app'
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core'
import { StatusBar, Style } from '@capacitor/status-bar'
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppNav from './components/AppNav.vue'
import LiveStatus from './components/LiveStatus.vue'
import MapControls from './components/MapControls.vue'
import MapView from './components/MapView.vue'
import MyTripBadge from './components/MyTripBadge.vue'
import NearbyVehicles from './components/NearbyVehicles.vue'
import Onboarding from './components/onboarding/Onboarding.vue'
import SearchBar from './components/SearchBar.vue'
import Toast from './components/Toast.vue'
import { loadAccount } from './composables/useAccount'
import { loadChat } from './composables/useChat'
import { checkin, resumeCheckin } from './composables/useCheckin'
import { activeJourney, startJourneySync } from './composables/useJourney'
import { startNotifications } from './composables/useNotifications'
import { startGpsFeed } from './composables/useGps'
import { loadOnboarding } from './composables/useOnboarding'
import { startSavedSync } from './composables/useSavedJourneys'
import { isStopTab, showStop } from './composables/useStation'
import { restoreTheme, theme } from './composables/useTheme'
import { selectedId } from './composables/useTrip'
import { fetchServerTime } from './lib/api'
import { restoreLanguage } from './i18n'
import { handleBack } from './lib/back'
import { syncClock } from './lib/clock'

const route = useRoute()
const router = useRouter()
const onMap = computed(
  () => route.name === 'home' || route.name === 'trip' || route.name === 'stop' || route.name === 'chat' || route.name === 'journeyMap',
)
/** the journey on the map: nothing but the journey, no search bar, no status */
const journeyMap = computed(() => route.name === 'journeyMap')
const withSheet = computed(() => route.name === 'trip' || route.name === 'stop' || route.name === 'chat' || route.name === 'journeyMap')

// the URL is the source of truth for which vehicle or station is selected;
// the chat shows the vehicle you are checked in to
watch(
  () => [route.name, route.params.id, checkin.value?.tripId, route.query.tab] as const,
  ([name, param, checkedIn, tab], old) => {
    const id = typeof param === 'string' && param ? param : null
    selectedId.value = name === 'trip' ? id : name === 'chat' ? (checkedIn ?? null) : null
    // a station of the journey (in its tab) opens on its info, one on the map on ?tab=… if given
    // (only when it is asked for anew: a check-in meanwhile must not switch the tab back)
    const wanted = name === 'journeyStop' ? 'info' : isStopTab(tab) ? tab : undefined
    const asked = wanted && (tab !== old?.[3] || param !== old?.[1] || name !== old?.[0]) ? wanted : undefined
    showStop(name === 'stop' || name === 'journeyStop' ? id : null, asked)
  },
  { immediate: true },
)

/** Icons in the status and gesture bar that show on the app's colors: "Dark" are light icons for a dark app. */
function styleSystemBars() {
  if (!Capacitor.isNativePlatform()) return
  const dark = theme.value === 'dark'
  // both plugins set the status bar again when the system's dark mode changes, so both have to know
  void StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => undefined)
  void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined)
}
watch(theme, styleSystemBars)

const resync = () => void syncClock(fetchServerTime).catch(() => undefined)
const onVisibility = () => document.visibilityState === 'visible' && resync()
let stopGpsFeed: (() => void) | null = null
let stopSavedSync: (() => void) | null = null
let stopJourneySync: (() => void) | null = null
let stopNotifications: (() => void) | null = null

onMounted(async () => {
  resync()
  stopGpsFeed = startGpsFeed()
  void loadChat()
  void loadAccount()
  // signed in, saved connections are the same on every device
  stopSavedSync = startSavedSync()
  void restoreLanguage()
  void restoreTheme()
  // the tutorial comes once, on the first start
  void loadOnboarding()
  resumeCheckin()
  // the journey you are on (journey tab): live data, and changes when you check in elsewhere
  stopJourneySync = startJourneySync()
  // in the apps: notifications about the journey, also while the app is closed
  stopNotifications = startNotifications(router)
  document.addEventListener('visibilitychange', onVisibility)
  if (!Capacitor.isNativePlatform()) return
  styleSystemBars()
  await CapApp.addListener('backButton', () => {
    if (handleBack()) return
    if (route.name === 'stats' || route.name === 'rides') void router.push({ name: 'profile' })
    // the planner shares its tab with the journey: back to the journey you are on
    else if (route.name === 'journeyMap' || route.name === 'journeyStop' || (route.name === 'planner' && activeJourney.value)) void router.push({ name: 'journey' })
    else if (route.name !== 'home') void router.push({ name: 'home' })
    else void CapApp.exitApp()
  })
  await CapApp.addListener('resume', resync)
})

onBeforeUnmount(() => {
  stopGpsFeed?.()
  stopSavedSync?.()
  stopJourneySync?.()
  stopNotifications?.()
  document.removeEventListener('visibilitychange', onVisibility)
  if (Capacitor.isNativePlatform()) void CapApp.removeAllListeners()
})
</script>

<template>
  <div class="shell">
    <main class="main">
      <MapView />

      <div v-show="onMap && !journeyMap" class="top">
        <SearchBar class="search" />
      </div>

      <div v-show="onMap" class="controls-slot" :class="{ 'no-search': journeyMap }">
        <MapControls :filter="!journeyMap" />
      </div>

      <div class="toast-slot">
        <Toast />
      </div>

      <div v-show="onMap && !journeyMap" class="status" :class="{ 'with-sheet': withSheet }">
        <MyTripBadge />
        <NearbyVehicles />
        <LiveStatus />
      </div>

      <RouterView />
    </main>

    <AppNav />

    <Onboarding />
  </div>
</template>

<style scoped>
/* main area on top/bottom of the nav; the nav already covers the safe area on its side */
.shell {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.main {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  --safe-bottom: 0px;
}

.top {
  position: absolute;
  top: calc(var(--safe-top) + 12px);
  left: calc(var(--safe-left) + 12px);
  right: calc(var(--safe-right) + 12px);
  z-index: 30;
}

.controls-slot {
  position: absolute;
  /* directly below the search bar: 12px offset + 54px bar + 10px gap */
  top: calc(var(--safe-top) + 76px);
  right: calc(var(--safe-right) + 12px);
  z-index: 25;
}

/* no search bar above them */
.controls-slot.no-search {
  top: calc(var(--safe-top) + 12px);
}

.toast-slot {
  position: absolute;
  top: calc(var(--safe-top) + 80px);
  left: 50%;
  transform: translateX(-50%);
  /* above the full-page tabs (connections, profile), below the nav */
  z-index: 48;
  pointer-events: none;
}

.status {
  position: absolute;
  left: 50%;
  /* close to the tab bar on phones */
  bottom: calc(var(--safe-bottom) + 8px);
  transform: translateX(-50%);
  z-index: 10;
  pointer-events: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  max-width: calc(100% - 24px);
}

/* the sheet covers the bottom on phones */
.status.with-sheet {
  display: none;
}

@media (min-width: 768px) {
  .main {
    --safe-bottom: env(safe-area-inset-bottom, 0px);
    --safe-top: 0px;
  }

  .top {
    right: auto;
    width: 380px;
    left: calc(var(--safe-left) + 16px);
    top: calc(var(--safe-top) + 16px);
  }

  .status {
    bottom: calc(var(--safe-bottom) + 18px);
  }

  .controls-slot,
  .controls-slot.no-search {
    top: calc(var(--safe-top) + 16px);
    right: calc(var(--safe-right) + 16px);
  }

  .status.with-sheet {
    display: block;
    left: calc(50% + 206px);
  }
}
</style>
