import { createToaster, type ToastOptions } from "@ui-sdk/core/toast"
import type { UiToastRegionElement } from "@ui-sdk/web/toast"

/**
 * One toaster per page: every `naos-toast` adds to it and every
 * `naos-toast-root` shows it, so a page should have a single root (#348).
 */
const notifications = createToaster<string | Node>({ duration: 5000 })
export const maxVisibleToasts = 4

/** Regions with focus in one of their toasts. */
const focusedRegions = new Set<UiToastRegionElement>()
const subscribe = notifications.subscribe

/** Runs the listener once per microtask, however many toasts were added or closed. */
function subscribeBatched(listener: VoidFunction, batches = () => true) {
  let subscribed = true
  let scheduled = false
  const unsubscribe = subscribe(() => {
    if (!batches()) return listener()
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      if (subscribed) listener()
    })
  })
  return () => {
    subscribed = false
    unsubscribe()
  }
}

/**
 * A region builds, measures and removes an element for each toast it gets to
 * see, also for one that newer toasts push back into the queue before the next
 * paint. It sees every step only while one of its toasts has focus: it hands
 * focus on, or back to where it was, reliably when toasts leave one by one.
 */
notifications.subscribe = (listener) => subscribeBatched(listener, () => !focusedRegions.size)

export function createNaosToast({
  closable,
  dismissLabel = "Dismiss",
  ...options
}: ToastOptions<string> & { closable: boolean; dismissLabel?: string }) {
  return notifications({
    ...options,
    dismissible: closable,
    cancel: closable ? { label: dismissLabel } : undefined,
  })
}

export function bindToastRegion(
  region: UiToastRegionElement,
  update: (count: number) => void,
  status: (id: string, state: string) => void,
  closeLabel: () => string,
) {
  region.renderToast = (toast, element) => {
    element.setAttribute("part", "toast")
    element.dataset.state = "visible"
    element.dataset.type = toast.type
    element.querySelector("ui-toast-title")?.setAttribute("part", "title")
    element.querySelector("ui-toast-description")?.setAttribute("part", "description")
    const close = element.querySelector("ui-toast-close button")
    close?.setAttribute("part", "close")
    close?.setAttribute("aria-label", closeLabel())
  }
  region.toaster = notifications
  let visible = new Set<string>()
  let disposed = false
  // Toasts reported so far. One that only drops out of the visible few is
  // still queued; it is reported gone once it leaves the toaster (#348).
  const reported = new Set<string>()
  // @ui-sdk/core@0.1.0-beta.26 only pauses on focus when the last input source
  // is keyboard/virtual, and WebKit can omit focusout when a focused toast is
  // removed from a shadow root. Hold our own focus pause while focus stays
  // inside the region, and clear both holds once focus leaves.
  const holdFocus = () => {
    focusedRegions.add(region)
    region.api.pause("naos-focus-in")
  }
  const clearFocusHold = () => {
    focusedRegions.delete(region)
    region.api.resume("naos-focus-in")
    region.api.resume("focus-in")
  }
  const releaseFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null
    // Without a next target, the focused toast may be on its way out. Resuming
    // right here would start an update inside the region's own (#663).
    if (!next) queueMicrotask(releaseStaleFocus)
    else if (!region.contains(next)) clearFocusHold()
  }
  const releaseFocus = (event: FocusEvent) => {
    if (!event.composedPath().includes(region)) clearFocusHold()
  }
  const releaseStaleFocus = () => {
    if (!disposed && !region.matches(":focus-within")) clearFocusHold()
  }
  const reportLeft = () => {
    const queued = new Set(notifications.toasts().map((toast) => toast.id))
    const next = new Set([...queued].slice(0, maxVisibleToasts))
    let leftVisible = false
    for (const id of reported) {
      if (!queued.has(id)) {
        reported.delete(id)
        leftVisible = true
        status(id, "dismissing")
        status(id, "unmounted")
      } else if (visible.has(id) && !next.has(id)) {
        leftVisible = true
        status(id, "queued")
      }
    }
    return { leftVisible, next }
  }
  const sync = () => {
    const { leftVisible, next } = reportLeft()
    // The toaster lists the newest first; report in the order they were added.
    for (const id of [...next].reverse()) {
      if (visible.has(id)) continue
      reported.add(id)
      status(id, "visible")
    }
    visible = next
    update(next.size)
    if (leftVisible) queueMicrotask(releaseStaleFocus)
  }
  sync()
  const unsubscribe = subscribeBatched(sync)
  region.addEventListener("focusin", holdFocus)
  region.addEventListener("focusout", releaseFocusOut)
  region.ownerDocument.addEventListener("focusin", releaseFocus, true)
  region.addEventListener("pointerleave", releaseStaleFocus)
  return () => {
    disposed = true
    unsubscribe()
    // Toasts that left right before the region does are still to be reported.
    reportLeft()
    clearFocusHold()
    region.removeEventListener("focusin", holdFocus)
    region.removeEventListener("focusout", releaseFocusOut)
    region.ownerDocument.removeEventListener("focusin", releaseFocus, true)
    region.removeEventListener("pointerleave", releaseStaleFocus)
  }
}
