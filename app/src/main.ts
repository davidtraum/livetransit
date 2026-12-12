import '@fontsource/nunito/600.css'
import '@fontsource/nunito/700.css'
import '@fontsource/nunito/800.css'
import '@fontsource/nunito/900.css'
import './styles/main.css'
import { Capacitor } from '@capacitor/core'
import { createApp } from 'vue'
import App from './App.vue'
import { i18n } from './i18n'
import { router } from './router'

async function boot() {
  // vehicle badges are drawn into a canvas with the app font, so wait for it (briefly)
  await Promise.race([
    document.fonts.load('800 13px Nunito'),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]).catch(() => undefined)
  createApp(App).use(i18n).use(router).mount('#app')
}

void boot()

// installable as a PWA in the browser; the native apps bundle everything themselves
if (import.meta.env.PROD && !Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}
