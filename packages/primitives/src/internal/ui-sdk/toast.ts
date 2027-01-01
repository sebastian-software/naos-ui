import { createToaster, type ToastOptions } from "@ui-sdk/core/toast"
import type { UiToastRegionElement } from "@ui-sdk/web/toast"

/**
 * One toaster per page: every `naos-toast` adds to it and every
 * `naos-toast-root` shows it, so a page should have a single root (#348).
 */
const notifications = createToaster<string | Node>({ duration: 5000 })
export const maxVisibleToasts = 4

/**
 * A region builds an element for each toast it gets to see. One that newer
 * toasts push out in the same task is only taken away in a microtask, so these
 * pile up, and each costs more than the last. That is why a region sees just
 * the first and the newest set of toasts added in one go: the first right away,
 * which replaces the ones shown so far, and the newest in a microtask. Both
 * come one by one, as focus and the order of the timeouts depend on it.
 */
const { subscribe, toasts: allToasts } = notifications
let shownToasts: ReturnType<typeof allToasts> | undefined
notifications.toasts = () => shownToasts ?? allToasts()
notifications.subscribe = (listener) => {
  let count = allToasts().length
  let added = 0
  let skipped = 0
  const settle = () => {
    const toasts = allToasts()
    const newest = toasts.slice(0, Math.min(skipped, maxVisibleToasts))
    const first = toasts.slice(skipped, added)
    // Leaves out the toasts this burst pushed out: their time starts when they
    // are shown again.
    const older = toasts.slice(added)
    added = 0
    skipped = 0
    for (let left = newest.length; left--;) {
      shownToasts = [...[...newest.slice(left), ...first].slice(0, maxVisibleToasts), ...older]
      listener()
      shownToasts = undefined
      // A handler added or closed a toast, so the region has seen them all.
      if (toasts !== allToasts()) return listener()
    }
  }
  const unsubscribe = subscribe(() => {
    shownToasts = undefined
    const more = allToasts().length - count
    count += more
    if (more > 0) {
      if (added === 0) queueMicrotask(settle)
      // More than one if a status handler added some before this got to run.
      added += more
      if (added > maxVisibleToasts) {
        skipped += more
        return
      }
    }
    if (skipped) settle()
    else listener()
  })
  return () => {
    skipped = 0
    unsubscribe()
  }
}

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
    region.api.pause("naos-focus-in")
  }
  const clearFocusHold = () => {
    region.api.resume("naos-focus-in")
    region.api.resume("focus-in")
  }
  const releaseFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null
    if (!next || !region.contains(next)) clearFocusHold()
  }
  const releaseFocus = (event: FocusEvent) => {
    if (!event.composedPath().includes(region)) clearFocusHold()
  }
  const releaseStaleFocus = () => {
    if (!disposed && !region.matches(":focus-within")) clearFocusHold()
  }
  const sync = () => {
    const queued = new Set(allToasts().map((toast) => toast.id))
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
    for (const id of next) {
      if (visible.has(id)) continue
      reported.add(id)
      status(id, "visible")
    }
    visible = next
    update(next.size)
    if (leftVisible) queueMicrotask(releaseStaleFocus)
  }
  sync()
  const unsubscribe = subscribe(sync)
  region.addEventListener("focusin", holdFocus)
  region.addEventListener("focusout", releaseFocusOut)
  region.ownerDocument.addEventListener("focusin", releaseFocus, true)
  region.addEventListener("pointerleave", releaseStaleFocus)
  return () => {
    disposed = true
    unsubscribe()
    clearFocusHold()
    region.removeEventListener("focusin", holdFocus)
    region.removeEventListener("focusout", releaseFocusOut)
    region.ownerDocument.removeEventListener("focusin", releaseFocus, true)
    region.removeEventListener("pointerleave", releaseStaleFocus)
  }
}
