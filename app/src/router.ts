import { createRouter, createWebHashHistory } from 'vue-router'
import ChatSheet from './components/ChatSheet.vue'
import GermanyView from './views/GermanyView.vue'
import JourneyMapSheet from './components/JourneyMapSheet.vue'
import JourneyView from './views/JourneyView.vue'
import StopSheet from './components/StopSheet.vue'
import TripSheet from './components/TripSheet.vue'
import PlannerView from './views/PlannerView.vue'
import PrivacyView from './views/PrivacyView.vue'
import ProfileView from './views/ProfileView.vue'
import RidesView from './views/RidesView.vue'
import SettingsView from './views/SettingsView.vue'
import StatsView from './views/StatsView.vue'

// /datenschutz is the privacy link on Google's sign-in consent screen; the app routes by hash.
// This must run before createWebHashHistory, which takes the current path as its base.
if (typeof location !== 'undefined' && ['/datenschutz', '/privacy'].includes(location.pathname.replace(/\/+$/, ''))) {
  history.replaceState(null, '', '/#/privacy')
}

/** Hash history works the same in the browser and inside the Capacitor webview. */
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'home', component: { render: () => null } },
    { path: '/trip/:id', name: 'trip', component: TripSheet },
    { path: '/stop/:id', name: 'stop', component: StopSheet },
    { path: '/chat', name: 'chat', component: ChatSheet },
    { path: '/connections', name: 'planner', component: PlannerView },
    { path: '/journey', name: 'journey', component: JourneyView },
    { path: '/journey/map', name: 'journeyMap', component: JourneyMapSheet },
    // a station of the journey, in a sheet over it
    { path: '/journey/stop/:id', name: 'journeyStop', component: JourneyView },
    // the delays in all of Germany
    { path: '/stats', name: 'germany', component: GermanyView },
    { path: '/profile', name: 'profile', component: ProfileView },
    { path: '/profile/stats', name: 'stats', component: StatsView },
    { path: '/profile/rides', name: 'rides', component: RidesView },
    { path: '/profile/settings', name: 'settings', component: SettingsView },
    { path: '/privacy', name: 'privacy', component: PrivacyView },
    // Former German paths, kept so saved links and bookmarks still work.
    { path: '/verbindungen', redirect: '/connections' },
    { path: '/fahrt', redirect: '/journey' },
    { path: '/fahrt/karte', redirect: '/journey/map' },
    { path: '/statistik', redirect: '/stats' },
    { path: '/profil', redirect: '/profile' },
    { path: '/profil/statistik', redirect: '/profile/stats' },
    { path: '/profil/fahrten', redirect: '/profile/rides' },
    { path: '/datenschutz', redirect: '/privacy' },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
