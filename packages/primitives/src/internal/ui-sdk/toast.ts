import { createToaster, type ToastOptions } from "@ui-sdk/core/toast"
import type { UiToastRegionElement } from "@ui-sdk/web/toast"

/**
 * One toaster per page: every `naos-toast` adds to it and every
 * `naos-toast-root` shows it, so a page should have a single root (#348).
 */
const notifications = createToaster<string | Node>({ duration: 5000 })
export const maxVisibleToasts = 4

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
  // Toasts reported so far. One that only drops out of the visible few is
  // still queued; it is reported gone once it leaves the toaster (#348).
  const reported = new Set<string>()
  const sync = () => {
    const queued = new Set(notifications.toasts().map((toast) => toast.id))
    const next = new Set([...queued].slice(0, maxVisibleToasts))
    for (const id of reported) {
      if (!queued.has(id)) {
        reported.delete(id)
        status(id, "dismissing")
        status(id, "unmounted")
      } else if (visible.has(id) && !next.has(id)) {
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
  }
  sync()
  const unsubscribe = notifications.subscribe(sync)
  // WebKit can omit focusout when a focused toast is removed from a shadow root.
  // Clear the SDK's focus hold when focus moves outside this region.
  const releaseFocus = (event: FocusEvent) => {
    if (!event.composedPath().includes(region)) region.api.resume("focus-in")
  }
  const releaseStaleFocus = () => {
    if (!region.matches(":focus-within")) region.api.resume("focus-in")
  }
  region.ownerDocument.addEventListener("focusin", releaseFocus, true)
  region.addEventListener("pointerleave", releaseStaleFocus)
  return () => {
    unsubscribe()
    region.ownerDocument.removeEventListener("focusin", releaseFocus, true)
    region.removeEventListener("pointerleave", releaseStaleFocus)
  }
}
