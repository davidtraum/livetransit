import { ref } from 'vue'

const media = window.matchMedia('(min-width: 768px)')

/** Tablets & desktop: sheets become a floating side panel, the nav moves to the top. */
export const isDesktop = ref(media.matches)
media.addEventListener('change', () => (isDesktop.value = media.matches))
