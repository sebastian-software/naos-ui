/** Whether `element` is currently promoted to the native Popover API top layer. */
function isTopLayerOpen(element: HTMLElement): boolean {
  try {
    return element.matches(":popover-open")
  } catch {
    return false
  }
}

/**
 * Marks `[part~="positioner"]` with `data-popover-fallback` in runtimes without
 * the Popover API (such as `happy-dom`), so CSS falls back to `data-state`
 * visibility while real browsers stay purely on `:popover-open`.
 */
export function syncTopLayerFallback(element: HTMLElement | null | undefined): void {
  if (!element) return
  if (typeof element.showPopover !== "function") {
    element.setAttribute("data-popover-fallback", "")
  } else {
    element.removeAttribute("data-popover-fallback")
  }
}

/**
 * Promotes a `[popover="manual"]` element into the browser's top layer so
 * `overflow: hidden` and `transform` ancestors cannot clip it. Returns `false`
 * when disconnected or when a `beforetoggle` listener cancels promotion;
 * returns `true` when promoted or in fallback runtimes without Popover API.
 *
 * Marks `trigger` as the anchor once promoted. It stays marked after closing,
 * so an exit animation keeps its place.
 */
export function showTopLayerPopover(
  element: HTMLElement | null | undefined,
  trigger: HTMLElement,
): boolean {
  if (!element?.isConnected) return false
  if (typeof element.showPopover !== "function") {
    element.setAttribute("data-popover-fallback", "")
    return true
  }
  element.removeAttribute("data-popover-fallback")
  if (isTopLayerOpen(element)) return true
  try {
    element.showPopover()
  } catch {
    return false
  }
  if (!isTopLayerOpen(element)) return false
  trigger.setAttribute("data-anchor", "")
  return true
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

/** Clears fallback JS positioning attributes and inline coordinates. */
export function clearFallbackPosition(element: HTMLElement): void {
  element.removeAttribute("data-fallback-positioned")
  element.style.removeProperty("left")
  element.style.removeProperty("top")
}

/** Walks up the composed ancestor chain crossing shadow roots and slots. */
function composedAncestors(node: Node): Element[] {
  const ancestors: Element[] = []
  let current: Node | null = node
  while (current) {
    const next: Node | null =
      (current as Element).assignedSlot ??
      current.parentNode ??
      (current instanceof ShadowRoot ? current.host : null)
    if (next instanceof Element) ancestors.push(next)
    current = next
  }
  return ancestors
}

/**
 * Lightweight JS positioning fallback for browsers without CSS Anchor
 * Positioning. Tracks scrolling across shadow-root boundaries and size changes,
 * placing `positioner` below `trigger` (flipping above when needed). Cleanup
 * stops observers without wiping inline coordinates so exit transitions stay
 * in place; call `clearFallbackPosition()` on CSS-anchored reopen or disconnect.
 */
export function positionBelowTriggerFallback(
  trigger: HTMLElement,
  positioner: HTMLElement,
  { sideOffset = 4, padding = 8 } = {},
): VoidFunction {
  positioner.setAttribute("data-fallback-positioned", "")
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
  for (const ancestor of composedAncestors(trigger)) {
    ancestor.addEventListener("scroll", update, { passive: true, signal: abort.signal })
  }
  const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null
  resizeObserver?.observe(trigger)
  resizeObserver?.observe(positioner)
  update()
  return () => {
    abort.abort()
    resizeObserver?.disconnect()
  }
}
