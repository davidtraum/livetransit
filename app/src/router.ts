import { createRouter, createWebHashHistory } from 'vue-router'
import TripSheet from './components/TripSheet.vue'
import DeparturesView from './views/DeparturesView.vue'

/** Hash history works the same in the browser and inside the Capacitor webview. */
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'home', component: { render: () => null } },
    { path: '/trip/:id', name: 'trip', component: TripSheet },
    { path: '/abfahrten', name: 'departures', component: DeparturesView },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
