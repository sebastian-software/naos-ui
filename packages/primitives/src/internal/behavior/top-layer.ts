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

/**
 * Whether the browser supports CSS Anchor Positioning (`position-anchor` and
 * `position-area`). When true, overlays rely on shadow-root-scoped CSS anchor
 * rules and skip the continuous JS positioning polling loop.
 */
export function supportsCssAnchorPositioning(): boolean {
  return (
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("position-anchor: --naos") &&
    CSS.supports("position-area: top")
  )
}

/**
 * Places a top-layer `[popover="manual"]` positioner at a one-shot viewport
 * coordinate (for pointer-triggered context menus), clamped inside the
 * viewport without starting a polling loop.
 */
export function positionAtPoint(
  element: HTMLElement,
  point: { x: number; y: number },
  padding = 8,
): void {
  element.setAttribute("data-point-positioned", "")
  element.style.left = "0px"
  element.style.top = "0px"
  const rect = element.getBoundingClientRect()
  const docEl = element.ownerDocument.documentElement
  const viewportWidth = docEl.clientWidth || globalThis.innerWidth || 0
  const viewportHeight = docEl.clientHeight || globalThis.innerHeight || 0
  const maxLeft = Math.max(padding, viewportWidth - rect.width - padding)
  const maxTop = Math.max(padding, viewportHeight - rect.height - padding)
  const left = Math.min(Math.max(point.x, padding), maxLeft)
  const top = Math.min(Math.max(point.y, padding), maxTop)
  element.style.left = `${Math.round(left)}px`
  element.style.top = `${Math.round(top)}px`
}

/** Clears one-shot pointer positioning so CSS anchor positioning applies. */
export function clearPointPosition(element: HTMLElement): void {
  element.removeAttribute("data-point-positioned")
  element.style.removeProperty("left")
  element.style.removeProperty("top")
}

/**
 * Lightweight JS positioning fallback for browsers without CSS Anchor
 * Positioning. Places `positioner` below `trigger` (flipping above when needed)
 * and clamps it to the viewport on scroll and resize.
 */
export function positionBelowTriggerFallback(
  trigger: HTMLElement,
  positioner: HTMLElement,
  { sideOffset = 4, padding = 8 } = {},
): VoidFunction {
  const update = () => {
    const anchor = trigger.getBoundingClientRect()
    const rect = positioner.getBoundingClientRect()
    const docEl = positioner.ownerDocument.documentElement
    const viewportWidth = docEl.clientWidth || globalThis.innerWidth || 0
    const viewportHeight = docEl.clientHeight || globalThis.innerHeight || 0
    const belowTop = anchor.bottom + sideOffset
    const aboveTop = anchor.top - rect.height - sideOffset
    const top =
      belowTop + rect.height <= viewportHeight - padding || aboveTop < padding
        ? Math.min(
            Math.max(belowTop, padding),
            Math.max(padding, viewportHeight - rect.height - padding),
          )
        : aboveTop
    const left = Math.min(
      Math.max(anchor.left, padding),
      Math.max(padding, viewportWidth - rect.width - padding),
    )
    positioner.style.left = `${Math.round(left)}px`
    positioner.style.top = `${Math.round(top)}px`
  }
  const abort = new AbortController()
  const win = positioner.ownerDocument.defaultView
  win?.addEventListener("scroll", update, { capture: true, passive: true, signal: abort.signal })
  win?.addEventListener("resize", update, { passive: true, signal: abort.signal })
  update()
  return () => {
    abort.abort()
    positioner.style.removeProperty("left")
    positioner.style.removeProperty("top")
  }
}
