<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { isDesktop } from '@/composables/useLayout'
import { overlayInset } from '@/composables/useMap'

/**
 * Detail panel on top of the map: a draggable bottom sheet on phones, a
 * floating side panel on tablets & desktop. Keeps the map camera clear of it.
 */
withDefaults(defineProps<{ label: string; /** height while collapsed on phones */ peek?: string }>(), { peek: '34%' })
const emit = defineEmits<{ close: [] }>()
const expanded = defineModel<boolean>('expanded', { default: false })

const sheet = ref<HTMLElement>()

// --- drag the sheet up / down on phones ---
let dragStartY = 0
let dragging = false
const dragOffset = ref(0)

function onPointerDown(e: PointerEvent) {
  if (isDesktop.value) return
  dragging = true
  dragStartY = e.clientY
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}

function onPointerMove(e: PointerEvent) {
  if (!dragging) return
  dragOffset.value = e.clientY - dragStartY
}

function onPointerUp() {
  if (!dragging) return
  dragging = false
  const dy = dragOffset.value
  dragOffset.value = 0
  if (Math.abs(dy) < 6) expanded.value = !expanded.value
  else if (dy < -40) expanded.value = true
  else if (dy > 40) {
    if (expanded.value) expanded.value = false
    else if (dy > 110) emit('close')
  }
}

// --- keep the map camera clear of the sheet ---
let observer: ResizeObserver | null = null

function reportInset() {
  const el = sheet.value
  if (!el) return
  overlayInset.value = isDesktop.value
    ? { bottom: 0, left: el.offsetWidth + 16 }
    : { bottom: Math.min(el.offsetHeight, window.innerHeight * 0.5), left: 0 }
}

watch(isDesktop, reportInset)

onMounted(() => {
  observer = new ResizeObserver(reportInset)
  if (sheet.value) observer.observe(sheet.value)
  reportInset()
})

onBeforeUnmount(() => {
  observer?.disconnect()
  overlayInset.value = { bottom: 0, left: 0 }
})
</script>

<template>
  <aside
    ref="sheet"
    class="sheet"
    :class="{ expanded: expanded || isDesktop, dragging: dragOffset !== 0 }"
    :style="{ '--peek': peek, transform: dragOffset ? `translateY(${Math.max(-80, dragOffset)}px)` : undefined }"
    :aria-label="label"
  >
    <div class="grab" @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerUp" @pointercancel="onPointerUp">
      <span class="handle" />
      <slot name="header" />
    </div>
    <slot />
  </aside>
</template>

<style scoped>
.sheet {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  /* above the map controls, below the search bar */
  z-index: 27;
  display: flex;
  flex-direction: column;
  max-height: var(--peek);
  padding: 0 16px calc(16px + var(--safe-bottom));
  border-radius: 26px 26px 0 0;
  border: 2px solid var(--line);
  border-bottom: 0;
  background: var(--surface);
  box-shadow: 0 -8px 30px rgba(0, 0, 0, 0.1);
  animation: sheet-in 220ms cubic-bezier(0.2, 0.9, 0.3, 1.2);
  transition:
    max-height 260ms cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 200ms ease;
}

.sheet.expanded {
  max-height: 78%;
}

.sheet.dragging {
  transition: none;
}

@keyframes sheet-in {
  from {
    transform: translateY(40px);
    opacity: 0;
  }
}

.grab {
  touch-action: none;
  cursor: grab;
}

.handle {
  display: block;
  width: 44px;
  height: 5px;
  margin: 10px auto 6px;
  border-radius: 999px;
  background: var(--line);
}

/* ---- tablets & desktop: floating side panel ---- */
@media (min-width: 768px) {
  .sheet,
  .sheet.expanded {
    top: calc(var(--safe-top) + 84px);
    left: calc(var(--safe-left) + 16px);
    right: auto;
    bottom: 16px;
    width: 380px;
    max-height: none;
    padding-bottom: 16px;
    border-radius: var(--radius-lg);
    border-bottom: 2px solid var(--line);
    box-shadow: var(--shadow-float);
    animation: pop-in 180ms ease-out;
  }

  .handle {
    visibility: hidden;
    height: 0;
    margin: 6px 0 0;
  }

  .grab {
    cursor: default;
  }
}
</style>
