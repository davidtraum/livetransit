<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { LOCALES, type Locale } from '@/i18n/detect'
import StoreFrame from './StoreFrame.vue'
import { FORMATS, formatById, isScene, SCENES } from './formats'
import { scene as data } from './scene'

/**
 * The screenshot generator (screenshots.html, dev server only): every store
 * screenshot of a format and language side by side. With ?scene=… one
 * screenshot alone at its real size: that is what `npm run screenshots` saves.
 */
const params = new URLSearchParams(location.search)
const sceneParam = params.get('scene')
const single = isScene(sceneParam) ? sceneParam : null

const formatId = ref(formatById(params.get('format')).id)
const lang = ref<Locale>(LOCALES.includes(params.get('lang') as Locale) ? (params.get('lang') as Locale) : 'de')
const format = computed(() => formatById(formatId.value))

watch([formatId, lang], () => {
  const q = new URLSearchParams({ format: formatId.value, lang: lang.value })
  history.replaceState(null, '', `?${q}`)
})

// the overview: as large as fits next to each other
const viewport = ref({ width: window.innerWidth, height: window.innerHeight })
const onResize = () => (viewport.value = { width: window.innerWidth, height: window.innerHeight })
onMounted(() => window.addEventListener('resize', onResize))
onBeforeUnmount(() => window.removeEventListener('resize', onResize))

const preview = computed(() => {
  const w = format.value.width / format.value.scale
  const h = format.value.height / format.value.scale
  const gap = 24
  const byWidth = (viewport.value.width - 48 - gap * (SCENES.length - 1)) / SCENES.length / w
  const byHeight = (viewport.value.height - 150) / h
  const s = Math.max(0.1, Math.min(byWidth, byHeight))
  return { scale: s, width: w * s, height: h * s }
})

const command = computed(() => `npm run screenshots -- --format ${formatId.value} --lang ${lang.value}`)
const recorded = computed(() => new Date(data.recordedAt * 1000).toLocaleString(lang.value, { dateStyle: 'medium', timeStyle: 'short' }))
</script>

<template>
  <StoreFrame v-if="single" :format="format" :scene="single" :lang="lang" />

  <div v-else class="generator">
    <header>
      <h1>Store-Screenshots</h1>
      <label>
        Format
        <select v-model="formatId">
          <option v-for="f in FORMATS" :key="f.id" :value="f.id">
            {{ f.store === 'apple' ? 'App Store' : 'Google Play' }} · {{ f.label }} · {{ f.width }}×{{ f.height }}
          </option>
        </select>
      </label>
      <label>
        Sprache
        <select v-model="lang">
          <option v-for="l in LOCALES" :key="l" :value="l">{{ l.toUpperCase() }}</option>
        </select>
      </label>
      <span class="hint">
        Daten: {{ data.name }}, {{ recorded }} · Speichern: <code>{{ command }}</code>
      </span>
    </header>

    <main>
      <figure v-for="(s, i) in SCENES" :key="`${formatId}-${lang}-${s}`" :style="{ width: `${preview.width}px` }">
        <div class="scaled" :style="{ width: `${preview.width}px`, height: `${preview.height}px` }">
          <div :style="{ transform: `scale(${preview.scale})`, transformOrigin: 'top left' }">
            <StoreFrame :format="format" :scene="s" :lang="lang" />
          </div>
        </div>
        <figcaption>{{ i + 1 }} · {{ s }}</figcaption>
      </figure>
    </main>
  </div>
</template>

<style>
*,
*::before,
*::after {
  box-sizing: border-box;
}

html,
body {
  margin: 0;
  background: #1b1e22;
}
</style>

<style scoped>
.generator {
  min-height: 100vh;
  padding: 16px 24px 24px;
  color: #e9ecef;
  font: 14px/1.4 Inter, system-ui, sans-serif;
}

header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 20px;
  margin-bottom: 18px;
}

h1 {
  margin: 0;
  font-size: 18px;
}

label {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #adb5bd;
}

select {
  padding: 6px 8px;
  border: 1px solid #3a3f45;
  border-radius: 8px;
  background: #24282d;
  color: #fff;
  font: inherit;
}

.hint {
  color: #868e96;
}

code {
  padding: 2px 6px;
  border-radius: 6px;
  background: #24282d;
  color: #d0f0d8;
}

main {
  display: flex;
  gap: 24px;
}

figure {
  margin: 0;
}

.scaled {
  overflow: hidden;
  border-radius: 10px;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.4);
}

figcaption {
  margin-top: 8px;
  color: #868e96;
  text-align: center;
}
</style>
