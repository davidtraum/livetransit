<script setup lang="ts">
/** Small inline icon set (stroke icons, 24px grid). */
defineProps<{
  name:
    | 'search'
    | 'close'
    | 'locate'
    | 'layers'
    | 'spinner'
    | 'refresh'
    | 'stop'
    | 'pin'
    | 'pin-off'
    | 'chevron'
    | 'follow'
    | 'map'
    | 'clock'
    | 'route'
    | 'stats'
    | 'swap'
    | 'walk'
    | 'history'
    | 'checkin'
    | 'person'
    | 'trash'
    | 'chat'
    | 'send'
    | 'nearby'
    | 'camera'
    | 'edit'
    | 'logout'
    | 'check'
    | 'image'
    | 'plus'
    | 'bookmark'
    | 'chart'
    | 'journey'
    | 'alert'
    | 'list'
    | 'speed'
    | 'navigate'
    | 'info'
    | 'elevator'
    | 'escalator'
    | 'accessible'
    | 'phone'
    | 'ticket'
    | 'bell'
    | 'settings'
    | 'gear'
}>()
</script>

<template>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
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
    <template v-else-if="name === 'refresh'">
      <path d="M20 12a8 8 0 1 1-2.34-5.66" />
      <path d="M20 4v4.5h-4.5" />
    </template>
    <template v-else-if="name === 'stop'">
      <rect x="5" y="3.5" width="14" height="14" rx="4" />
      <path d="M8.5 21 10 17.5M15.5 21 14 17.5M5 10h14" />
    </template>
    <template v-else-if="name === 'pin'">
      <path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 1 1 13 0c0 5.2-6.5 11-6.5 11Z" />
      <circle cx="12" cy="10" r="2.2" />
    </template>
    <template v-else-if="name === 'pin-off'">
      <path d="M8.2 5.2A6.5 6.5 0 0 1 18.5 10c0 1.7-.7 3.4-1.6 4.9M14.6 17.9c-1.4 1.7-2.6 3.1-2.6 3.1s-6.5-5.8-6.5-11c0-.6.1-1.2.2-1.7" />
      <path d="m3.5 3.5 17 17" />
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
    <template v-else-if="name === 'speed'">
      <path d="M4.5 17.5a8.5 8.5 0 1 1 15 0" />
      <path d="m12 14 4-5" />
      <circle cx="12" cy="14" r="1.2" fill="currentColor" />
    </template>
    <template v-else-if="name === 'clock'">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </template>
    <template v-else-if="name === 'route'">
      <circle cx="6" cy="5.5" r="2.5" />
      <circle cx="18" cy="18.5" r="2.5" />
      <path d="M8.5 5.5H15a3.5 3.5 0 0 1 0 7H9a3.5 3.5 0 0 0 0 7h6.5" />
    </template>
    <template v-else-if="name === 'stats'">
      <path d="M4 20h16" />
      <path d="M7 16.5v-5M12 16.5v-12M17 16.5v-8" stroke-width="3" />
    </template>
    <template v-else-if="name === 'swap'">
      <path d="M8 20V4M4.5 7.5 8 4l3.5 3.5M16 4v16M12.5 16.5 16 20l3.5-3.5" />
    </template>
    <template v-else-if="name === 'walk'">
      <circle cx="13.5" cy="4.5" r="1.8" fill="currentColor" />
      <path d="M12.5 8.5 11 14l-2.2 6.5M11 14l3 3v3.5M7.5 12.5l2.2-3.8 2.8-.4 2.3 3.2h2.2" />
    </template>
    <template v-else-if="name === 'checkin'">
      <path d="M12 22s-5-4.3-5-8.2a5 5 0 0 1 10 0c0 3.9-5 8.2-5 8.2Z" />
      <circle cx="12" cy="13.8" r="1.6" fill="currentColor" />
      <path d="M8.6 6.4a5 5 0 0 1 6.8 0M5.9 3.7a8.8 8.8 0 0 1 12.2 0" />
    </template>
    <template v-else-if="name === 'person'">
      <circle cx="12" cy="7.5" r="3.8" />
      <path d="M4.5 21a7.5 7.5 0 0 1 15 0" />
    </template>
    <template v-else-if="name === 'history'">
      <path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5" />
      <path d="M4 4v4.5h4.5M12 8v4l2.5 2" />
    </template>
    <template v-else-if="name === 'trash'">
      <path d="M4 6.5h16M9.5 6.5V4h5v2.5M6 6.5l1 13.5h10l1-13.5M10 10.5v6M14 10.5v6" />
    </template>
    <template v-else-if="name === 'chat'">
      <path d="M6 4.5h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-6l-4.5 3.5v-3.5H6a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3Z" />
      <path d="M8 10h8M8 13.5h5" />
    </template>
    <template v-else-if="name === 'send'">
      <path d="M21 3 3 10.2l7.2 3.6L13.8 21 21 3Z" fill="currentColor" fill-opacity="0.15" />
      <path d="m21 3-10.8 10.8" />
    </template>
    <template v-else-if="name === 'nearby'">
      <rect x="9" y="7" width="6" height="7" rx="1.8" />
      <path d="M10.2 17.5 11 14M13.8 17.5 13 14" />
      <path d="M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8" />
    </template>
    <template v-else-if="name === 'camera'">
      <path d="M4 8.5a2 2 0 0 1 2-2h2.2L9.8 4h4.4l1.6 2.5H18a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8.5Z" />
      <circle cx="12" cy="13" r="3.5" />
    </template>
    <template v-else-if="name === 'edit'">
      <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" />
      <path d="m13.5 6.5 4 4" />
    </template>
    <template v-else-if="name === 'logout'">
      <path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4" />
      <path d="M14.5 16.5 19 12l-4.5-4.5M19 12H9.5" />
    </template>
    <template v-else-if="name === 'info'">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5" />
      <circle cx="12" cy="7.8" r="0.6" fill="currentColor" />
    </template>
    <template v-else-if="name === 'elevator'">
      <rect x="4" y="3" width="16" height="18" rx="2.5" />
      <path d="m8.5 9 2-2.5 2 2.5M11.5 15l2 2.5 2-2.5" />
    </template>
    <template v-else-if="name === 'escalator'">
      <path d="M3.5 19.5h4l9-11h4" />
      <circle cx="11" cy="6" r="1.6" />
    </template>
    <template v-else-if="name === 'accessible'">
      <circle cx="12" cy="4.5" r="1.6" />
      <path d="M12 7.5v6h5l2 5" />
      <path d="M12 10.5h4.5" />
      <path d="M8.5 11a5 5 0 1 0 6.8 6.5" />
    </template>
    <template v-else-if="name === 'phone'">
      <path d="M5 4h3.5l1.7 4.3-2.2 1.4a11 11 0 0 0 6.3 6.3l1.4-2.2L20 15.5V19a1.5 1.5 0 0 1-1.6 1.5A16.5 16.5 0 0 1 3.5 5.6 1.5 1.5 0 0 1 5 4Z" />
    </template>
    <template v-else-if="name === 'check'">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </template>
    <template v-else-if="name === 'image'">
      <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
      <circle cx="9" cy="10" r="1.8" />
      <path d="m20.5 16-5-5-8.5 8.5" />
    </template>
    <template v-else-if="name === 'plus'">
      <path d="M12 5v14M5 12h14" />
    </template>
    <template v-else-if="name === 'bookmark'">
      <path d="M6.5 4h11v16.5L12 16.5l-5.5 4z" />
    </template>
    <template v-else-if="name === 'chart'">
      <path d="M4 20h16M7 16.5v-5M12 16.5V5.5M17 16.5v-8" />
    </template>
    <template v-else-if="name === 'journey'">
      <circle cx="6.5" cy="5" r="2.2" />
      <circle cx="6.5" cy="19" r="2.2" fill="currentColor" />
      <path d="M6.5 7.2v9.6M11.5 5H20M11.5 12H20M11.5 19h5.5" />
    </template>
    <template v-else-if="name === 'alert'">
      <path d="M10.3 4.2 2.9 17.5A2 2 0 0 0 4.6 20.5h14.8a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9.5v4.2" />
      <circle cx="12" cy="17" r="0.6" fill="currentColor" />
    </template>
    <template v-else-if="name === 'list'">
      <path d="M9.5 6.5H20M9.5 12H20M9.5 17.5H20" />
      <circle cx="4.8" cy="6.5" r="0.9" fill="currentColor" />
      <circle cx="4.8" cy="12" r="0.9" fill="currentColor" />
      <circle cx="4.8" cy="17.5" r="0.9" fill="currentColor" />
    </template>
    <template v-else-if="name === 'navigate'">
      <path d="M20.5 3.5 3.5 10.6l7.1 2.8 2.8 7.1 7.1-17Z" />
    </template>
    <template v-else-if="name === 'ticket'">
      <path d="M3.5 8a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v1.5a2.5 2.5 0 0 0 0 5V16a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-1.5a2.5 2.5 0 0 0 0-5Z" />
      <path d="M14.5 6.5v1.5M14.5 11.25v1.5M14.5 16v1.5" />
    </template>
    <template v-else-if="name === 'bell'">
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15Z" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    </template>
    <template v-else-if="name === 'settings'">
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </template>
    <template v-else-if="name === 'gear'">
      <path d="M10.3 3.6a1.7 1.7 0 0 1 3.4 0l.2 1a1.7 1.7 0 0 0 2.4 1l.9-.5a1.7 1.7 0 0 1 2.4 2.4l-.5.9a1.7 1.7 0 0 0 1 2.4l1 .2a1.7 1.7 0 0 1 0 3.4l-1 .2a1.7 1.7 0 0 0-1 2.4l.5.9a1.7 1.7 0 0 1-2.4 2.4l-.9-.5a1.7 1.7 0 0 0-2.4 1l-.2 1a1.7 1.7 0 0 1-3.4 0l-.2-1a1.7 1.7 0 0 0-2.4-1l-.9.5a1.7 1.7 0 0 1-2.4-2.4l.5-.9a1.7 1.7 0 0 0-1-2.4l-1-.2a1.7 1.7 0 0 1 0-3.4l1-.2a1.7 1.7 0 0 0 1-2.4l-.5-.9a1.7 1.7 0 0 1 2.4-2.4l.9.5a1.7 1.7 0 0 0 2.4-1Z" />
      <circle cx="12" cy="12" r="3" />
    </template>
  </svg>
</template>
