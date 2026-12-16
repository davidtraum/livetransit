import { fileURLToPath, URL } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@shared': fileURLToPath(new URL('../shared', import.meta.url)),
      // notifications are native only: the web build goes without the Firebase JS SDK
      'firebase/messaging': fileURLToPath(new URL('./src/lib/firebaseWebStub.ts', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // in dev the worker runs locally via `wrangler dev`
    proxy: { '/api': 'http://127.0.0.1:8787' },
    fs: { allow: ['..'] },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
})
