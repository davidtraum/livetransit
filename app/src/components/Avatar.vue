<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { apiUrl } from '@/lib/api'

/** Round profile picture; the first letter of the name on a steady colour when there is none (or it does not load). */
const props = withDefaults(
  defineProps<{
    picture?: string | null
    name?: string | null
    /** picks the colour behind the letter, so the same person keeps it */
    seed?: string | null
    size?: number
    /** alt text; empty = decorative */
    label?: string
  }>(),
  { picture: null, name: null, seed: null, size: 40, label: '' },
)

const COLORS = ['#2b70c9', '#ea2b2b', '#58a700', '#e08300', '#a568cc', '#1899d6', '#d6338a', '#0f9488']

const failed = ref(false)
watch(
  () => props.picture,
  () => (failed.value = false),
)

const src = computed(() => (props.picture && !failed.value ? apiUrl(props.picture) : null))
const letter = computed(() => Array.from(props.name?.trim() ?? '')[0]?.toLocaleUpperCase() ?? '')
const color = computed(() => {
  let h = 0
  for (const ch of props.seed ?? props.name ?? '') h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return COLORS[h % COLORS.length]
})
</script>

<template>
  <span
    class="avatar"
    :style="{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.44)}px`, background: src ? undefined : color }"
    :role="label ? 'img' : undefined"
    :aria-label="label || undefined"
    :aria-hidden="label ? undefined : 'true'"
  >
    <img v-if="src" :src="src" alt="" referrerpolicy="no-referrer" loading="lazy" decoding="async" @error="failed = true" />
    <template v-else-if="letter">{{ letter }}</template>
    <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round">
      <circle cx="12" cy="9" r="3.6" />
      <path d="M5.5 20a6.5 6.5 0 0 1 13 0" />
    </svg>
  </span>
</template>

<style scoped>
.avatar {
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 50%;
  background: var(--surface-soft);
  color: #fff;
  font-weight: 900;
  line-height: 1;
  user-select: none;
}

img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

svg {
  width: 62%;
  height: 62%;
}
</style>
