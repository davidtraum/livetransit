<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { isDesktop } from '@/composables/useLayout'
import { overlayInset } from '@/composables/useMap'

/**
 * Detail panel on top of the map: a draggable bottom sheet on phones, a
 * floating side panel on tablets & desktop. Keeps the map camera clear of it.
 */
const props = withDefaults(
  defineProps<{
    label: string
    /** height while collapsed on phones, in % of the map */
    peek?: string
    /** the search bar is on the map above it (tablets & desktop: the panel starts below it) */
    searchBar?: boolean
    /** on phones it can be pulled down until only its header is left (and closed from there) */
    minimizable?: boolean
  }>(),
  { peek: '34%', searchBar: true, minimizable: false },
)
const emit = defineEmits<{ close: [] }>()
const expanded = defineModel<boolean>('expanded', { default: false })

/** height while expanded on phones, as a fraction of the map: all of it */
const EXPANDED = 1

const sheet = ref<HTMLElement>()
const grab = ref<HTMLElement>()
/** pulled down on a phone: only the header is left */
const minimized = ref(false)
/** being dragged: the content below the header shows again */
const lifted = ref(false)
/** height of the handle and the header, in px */
const headerHeight = ref(0)
/** expanded on a phone and tall enough to reach the top: only then does it need room for the notch */
const atTop = ref(false)

// --- drag the sheet up / down on phones ---
// The sheet grows and shrinks with the finger (bottom edge stays put), so the
// content fills it right away. Styles are set directly: a drag is per frame.
let dragStartY = 0
let dragging = false
let dragOffset = 0
let startHeight = 0
/** below this height the sheet slides down instead of shrinking */
let minHeight = 0
let peekHeight = 0
let maxHeight = 0

/** soft resistance past the top: approaches 60px however far you pull */
const rubber = (px: number) => (60 * px) / (px + 120)

/** The header, the border above it and the safe area below it (same as .minimized in the styles). */
function minimizedHeight(el: HTMLElement) {
  // scroll-margin-bottom carries the safe area in px
  return headerHeight.value + 1 + (parseFloat(getComputedStyle(el).scrollMarginBottom) || 0)
}

function onPointerDown(e: PointerEvent) {
  const el = sheet.value
  const area = el?.offsetParent as HTMLElement | null
  if (isDesktop.value || !el || !area) return
  dragging = true
  dragStartY = e.clientY
  dragOffset = 0
  startHeight = el.offsetHeight
  peekHeight = props.peek.endsWith('%') ? (parseFloat(props.peek) / 100) * area.clientHeight : startHeight
  minHeight = Math.min(startHeight, props.minimizable ? minimizedHeight(el) : peekHeight)
  maxHeight = Math.max(startHeight, area.clientHeight * EXPANDED)
  el.style.transition = 'none'
  // above the search bar while it may reach the top
  el.style.zIndex = '31'
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}

function onPointerMove(e: PointerEvent) {
  const el = sheet.value
  if (!dragging || !el) return
  dragOffset = e.clientY - dragStartY
  const wanted = startHeight - dragOffset
  lifted.value = true
  // too low for the buttons below the header: cut them off instead of letting them stick out
  el.style.overflow = props.minimizable && wanted > minHeight && wanted < peekHeight ? 'hidden' : ''
  if (wanted <= minHeight) {
    el.style.maxHeight = `${minHeight}px`
    el.style.transform = `translateY(${minHeight - wanted}px)`
    return
  }
  el.style.maxHeight = `${Math.min(wanted, maxHeight)}px`
  // content too short (or already at the top): lift it a little, the filler below covers the gap
  const overshoot = wanted - el.offsetHeight
  el.style.transform = overshoot > 0 ? `translateY(${-rubber(overshoot)}px)` : ''
}

function onPointerUp() {
  const el = sheet.value
  if (!dragging || !el) return
  dragging = false
  lifted.value = false
  const dy = dragOffset
  const height = startHeight - dy
  // clearing the inline styles lets the sheet ease into its resting height
  el.style.transition = ''
  el.style.maxHeight = ''
  el.style.transform = ''
  el.style.zIndex = ''
  el.style.overflow = ''
  if (minimized.value) {
    if (dy > 40) emit('close')
    else if (dy < -40 || Math.abs(dy) < 6) {
      minimized.value = false
      // pulled up most of the way: all of it, else the usual height
      expanded.value = height > (peekHeight + maxHeight) / 2
    }
  } else if (Math.abs(dy) < 6) expanded.value = !expanded.value
  else if (dy < -40) expanded.value = true
  else if (dy > 40) {
    // the full sheet stops at the usual height, unless it was pulled down further
    if (props.minimizable && (!expanded.value || height < (minHeight + peekHeight) / 2)) {
      minimized.value = true
      expanded.value = false
    } else if (expanded.value) expanded.value = false
    else if (dy > 110) emit('close')
  }
  reportInset()
}

// --- keep the map camera clear of the sheet ---
let observer: ResizeObserver | null = null

function reportInset() {
  const el = sheet.value
  if (grab.value) headerHeight.value = grab.value.offsetHeight
  // not on every frame of a drag: the map re-pads once the sheet settles
  if (!el || dragging) return
  fitTop(el)
  overlayInset.value = isDesktop.value
    ? { bottom: 0, left: el.offsetWidth + 16 }
    : { bottom: Math.min(el.offsetHeight, window.innerHeight * 0.5), left: 0 }
}

/**
 * A short sheet (a chat with few messages) stays at the bottom even when
 * expanded; padding it for the notch would only leave a blank band above it.
 */
function fitTop(el: HTMLElement) {
  const area = el.offsetParent as HTMLElement | null
  if (isDesktop.value || !expanded.value || !area) {
    atTop.value = false
    return
  }
  const style = getComputedStyle(el)
  // scroll-margin-top carries the notch height in px, whether the padding is on or not
  const notch = parseFloat(style.scrollMarginTop) || 0
  const content = el.offsetHeight - (parseFloat(style.paddingTop) || 0)
  atTop.value = content + notch >= area.clientHeight - 1
}

watch(isDesktop, reportInset)
watch(expanded, (v) => {
  if (v) minimized.value = false
  reportInset()
})

onMounted(() => {
  observer = new ResizeObserver(reportInset)
  if (sheet.value) observer.observe(sheet.value)
  // a longer title arrives with the trip
  if (grab.value) observer.observe(grab.value)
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
    :class="{ expanded: expanded || isDesktop, minimized, lifted, 'at-top': atTop, 'no-search': !searchBar }"
    :style="{ '--peek': peek, '--expanded': `${EXPANDED * 100}%`, '--header': `${headerHeight}px` }"
    :aria-label="label"
  >
    <div ref="grab" class="grab" @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerUp" @pointercancel="onPointerUp">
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
  /* not for scrolling: lets the script read the safe areas in px */
  scroll-margin-top: var(--safe-top);
  scroll-margin-bottom: var(--safe-bottom);
  padding: 0 16px calc(16px + var(--safe-bottom));
  border-radius: 18px 18px 0 0;
  border: 1px solid var(--line);
  border-bottom: 0;
  background: var(--surface);
  box-shadow: 0 -8px 30px rgba(0, 0, 0, 0.1);
  animation: sheet-in 220ms cubic-bezier(0.2, 0.8, 0.2, 1);
  transition:
    max-height 260ms cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 200ms ease,
    padding-top 260ms ease,
    /* stay above the search bar until it has shrunk back */
    z-index 0s linear 260ms;
}

/* full height on phones: covers the search bar, clear of the notch */
@media (max-width: 767px) {
  .sheet.expanded {
    max-height: var(--expanded);
    z-index: 31;
    transition-delay: 0s;
  }

  .sheet.expanded.at-top {
    padding-top: var(--safe-top);
  }

  /* only the handle and the header (and the border above them) */
  .sheet.minimized {
    max-height: calc(var(--header) + 1px + var(--safe-bottom));
  }

  /* the rest is out of sight: not to be tapped or focused either */
  .sheet.minimized:not(.lifted) > :slotted(*) {
    visibility: hidden;
    transition: visibility 0s linear 260ms;
  }
}

/* sheet surface continuing below the edge, so lifting it never shows the map underneath */
.sheet::after {
  content: '';
  position: absolute;
  top: 100%;
  left: -1px;
  right: -1px;
  height: 80px;
  border: 1px solid var(--line);
  border-top: 0;
  border-bottom: 0;
  background: var(--surface);
  pointer-events: none;
}

@keyframes sheet-in {
  from {
    transform: translateY(40px);
    opacity: 0;
  }
}

.grab {
  flex-shrink: 0;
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
    border-bottom: 1px solid var(--line);
    box-shadow: var(--shadow-float);
    animation: pop-in 180ms ease-out;
  }

  .sheet.no-search,
  .sheet.no-search.expanded {
    top: calc(var(--safe-top) + 16px);
  }

  .sheet::after {
    display: none;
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
