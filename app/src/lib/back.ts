/**
 * Things the Android back button should close before it navigates, newest
 * last (an open dialog, ...). Each entry closes itself and leaves the stack.
 */
const handlers: (() => void)[] = []

/** Registers `close` until the returned function is called. */
export function onBack(close: () => void): () => void {
  handlers.push(close)
  return () => {
    const i = handlers.lastIndexOf(close)
    if (i >= 0) handlers.splice(i, 1)
  }
}

/** Closes the newest open thing; false if there was nothing to close. */
export function handleBack(): boolean {
  const close = handlers.at(-1)
  if (!close) return false
  close()
  return true
}
