/**
 * Calls every listener even when one of them throws. A listener's error
 * belongs to that listener, not to the state change that triggered it, so it
 * is reported asynchronously instead of escaping into the writer (where it
 * would, for example, turn a successful fetch into an error state) or
 * skipping the remaining listeners.
 */
export function notifyListeners(listeners: Iterable<() => void>): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch (error) {
      reportListenerError(error)
    }
  }
}

// Deferred so neither the error nor a misbehaving reporter can interrupt the
// listener loop or the write that triggered it.
export function reportListenerError(error: unknown): void {
  queueMicrotask(() => {
    const report = (globalThis as { reportError?: (error: unknown) => void }).reportError
    if (typeof report === "function") {
      report(error)
      return
    }
    throw error
  })
}
