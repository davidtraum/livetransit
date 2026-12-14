import { createRouter, createWebHashHistory } from 'vue-router'
import ChatSheet from './components/ChatSheet.vue'
import JourneyMapSheet from './components/JourneyMapSheet.vue'
import JourneyView from './views/JourneyView.vue'
import StopSheet from './components/StopSheet.vue'
import TripSheet from './components/TripSheet.vue'
import PlannerView from './views/PlannerView.vue'
import PrivacyView from './views/PrivacyView.vue'
import ProfileView from './views/ProfileView.vue'
import RidesView from './views/RidesView.vue'
import StatsView from './views/StatsView.vue'

// /datenschutz is the privacy link on Google's sign-in consent screen; the app routes by hash.
// This must run before createWebHashHistory, which takes the current path as its base.
if (typeof location !== 'undefined' && location.pathname.replace(/\/+$/, '') === '/datenschutz') history.replaceState(null, '', '/#/datenschutz')

/** Hash history works the same in the browser and inside the Capacitor webview. */
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'home', component: { render: () => null } },
    { path: '/trip/:id', name: 'trip', component: TripSheet },
    { path: '/stop/:id', name: 'stop', component: StopSheet },
    { path: '/chat', name: 'chat', component: ChatSheet },
    { path: '/verbindungen', name: 'planner', component: PlannerView },
    { path: '/fahrt', name: 'journey', component: JourneyView },
    { path: '/fahrt/karte', name: 'journeyMap', component: JourneyMapSheet },
    { path: '/profil', name: 'profile', component: ProfileView },
    { path: '/profil/statistik', name: 'stats', component: StatsView },
    { path: '/profil/fahrten', name: 'rides', component: RidesView },
    { path: '/datenschutz', name: 'privacy', component: PrivacyView },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
