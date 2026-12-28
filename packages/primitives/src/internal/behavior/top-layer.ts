/** Whether `element` is currently promoted to the native Popover API top layer. */
function isTopLayerOpen(element: HTMLElement): boolean {
  try {
    return element.matches(":popover-open")
  } catch {
    return false
  }
}

/**
 * Promotes a `[popover="manual"]` element into the browser's top layer so
 * `overflow: hidden` and `transform` ancestors cannot clip it. Guards feature
 * support and connection state so non-supporting runtimes (such as `happy-dom`)
 * and disconnected hosts degrade without throwing.
 */
export function showTopLayerPopover(element: HTMLElement | null | undefined): void {
  if (!element?.isConnected || typeof element.showPopover !== "function") return
  if (isTopLayerOpen(element)) return
  try {
    element.showPopover()
  } catch {
    // Ignore invalid state races when the host disconnects mid-update.
  }
}

/** Removes a `[popover="manual"]` element from the browser's top layer. */
export function hideTopLayerPopover(element: HTMLElement | null | undefined): void {
  if (!element?.isConnected || typeof element.hidePopover !== "function") return
  if (!isTopLayerOpen(element)) return
  try {
    element.hidePopover()
  } catch {
    // Ignore invalid state races if the browser already closed the popover.
  }
}
