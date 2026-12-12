<script setup lang="ts">
/** Small inline icon set (stroke icons, 24px grid). */
defineProps<{
  name: 'search' | 'close' | 'locate' | 'layers' | 'spinner' | 'stop' | 'pin' | 'chevron' | 'follow' | 'map' | 'clock'
}>()
</script>

<template>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <template v-if="name === 'search'">
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m20 20-4.6-4.6" />
    </template>
    <template v-else-if="name === 'close'">
      <path d="M6 6l12 12M18 6 6 18" />
    </template>
    <template v-else-if="name === 'locate'">
      <path d="M21 3 3 10.5l7.5 3 3 7.5L21 3Z" fill="currentColor" fill-opacity="0.15" />
    </template>
    <template v-else-if="name === 'layers'">
      <path d="m12 3 9 5-9 5-9-5 9-5Z" />
      <path d="m3 13 9 5 9-5" />
    </template>
    <template v-else-if="name === 'spinner'">
      <path d="M12 3a9 9 0 1 0 9 9" class="spin" style="transform-origin: 12px 12px" />
    </template>
    <template v-else-if="name === 'stop'">
      <rect x="5" y="3.5" width="14" height="14" rx="4" />
      <path d="M8.5 21 10 17.5M15.5 21 14 17.5M5 10h14" />
    </template>
    <template v-else-if="name === 'pin'">
      <path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 1 1 13 0c0 5.2-6.5 11-6.5 11Z" />
      <circle cx="12" cy="10" r="2.2" />
    </template>
    <template v-else-if="name === 'chevron'">
      <path d="m9 6 6 6-6 6" />
    </template>
    <template v-else-if="name === 'follow'">
      <circle cx="12" cy="12" r="3" fill="currentColor" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
      <circle cx="12" cy="12" r="7" />
    </template>
    <template v-else-if="name === 'map'">
      <path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4Z" />
      <path d="M9 4v14M15 6v14" />
    </template>
    <template v-else-if="name === 'clock'">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </template>
  </svg>
</template>
