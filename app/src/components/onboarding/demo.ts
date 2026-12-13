import { onBeforeUnmount, ref } from 'vue'

/** Made-up places of the demos; their names are translated (onboarding.places.*). */
export type Place = 'oldTown' | 'central' | 'fair' | 'airport' | 'market' | 'university'

/** Whether the user asked the system for less motion: demos then stand still. */
export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** A short "great!" after a demo was tried: `shown` is true for a moment after `celebrate()`. */
export function useCelebration(ms = 2200) {
  const shown = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  function reset() {
    clearTimeout(timer)
    shown.value = false
  }

  function celebrate() {
    reset()
    shown.value = true
    timer = setTimeout(() => (shown.value = false), ms)
  }

  onBeforeUnmount(reset)
  return { shown, celebrate, reset }
}
