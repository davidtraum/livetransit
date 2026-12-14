import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import './styles/main.css'
import { Capacitor } from '@capacitor/core'
import { createApp } from 'vue'
import App from './App.vue'
import { i18n } from './i18n'
import { restoreTab } from './lib/tabs'
import { router } from './router'

async function boot() {
  await Promise.all([
    // vehicle badges are drawn into a canvas with the app font, so wait for it (briefly)
    Promise.race([
      document.fonts.load('700 13px Inter'),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]).catch(() => undefined),
    // start in the tab looked at last
    restoreTab(router).catch(() => undefined),
  ])
  createApp(App).use(i18n).use(router).mount('#app')
}

void boot()

// installable as a PWA in the browser; the native apps bundle everything themselves
if (import.meta.env.PROD && !Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}
