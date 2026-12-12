import { createRouter, createWebHashHistory } from 'vue-router'
import StopSheet from './components/StopSheet.vue'
import TripSheet from './components/TripSheet.vue'
import PlannerView from './views/PlannerView.vue'

/** Hash history works the same in the browser and inside the Capacitor webview. */
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'home', component: { render: () => null } },
    { path: '/trip/:id', name: 'trip', component: TripSheet },
    { path: '/stop/:id', name: 'stop', component: StopSheet },
    { path: '/verbindungen', name: 'planner', component: PlannerView },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
