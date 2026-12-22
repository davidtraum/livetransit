/** Whether the user asked the system for less motion: things then change at once and demos stand still. */
export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}
