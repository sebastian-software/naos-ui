import {
  closeDescendantLayers,
  hasFocusInside,
  isInsideClosingAncestor,
  nextTabbable,
  registerOverlayLayer,
  resolveLayerActiveElement,
  type OverlayLayer,
} from "./layer-stack.js"
import {
  isInFlatTree,
  lockNativeDialogScroll,
  releaseNativeDialogScrollLock,
} from "./native-dialog.js"
import { shouldRestoreFocusAfterOutsidePress } from "./overlay.js"
import {
  clearFallbackPosition,
  hideTopLayerPopover,
  positionBelowTriggerFallback,
  showTopLayerPopover,
  supportsCssAnchorPositioning,
  syncTopLayerFallback,
} from "./top-layer.js"

type DismissReason =
  | "ancestor-close"
  | "close-button"
  | "escape-key"
  | "focus-out"
  | "outside-press"
  | "programmatic"
  | "trigger"

type BindNativePopoverOptions = {
  element: HTMLElement
  initialOpen: boolean
  modal: boolean
  onOpen(open: boolean): void
  root: ParentNode
}

/**
 * Coordinates a native `[popover="manual"]` popover: top-layer promotion,
 * modal scroll lock / focus containment / outside-click consumption, shared
 * overlay Escape isolation, descendant cascade-close, outside-press and
 * focus-out dismissal across shadow roots, focus return, and JS positioning
 * fallback when CSS Anchor Positioning isn't supported.
 */
export function bindNativePopover({
  element,
  initialOpen,
  modal: initialModal,
  onOpen,
  root,
}: BindNativePopoverOptions) {
  const trigger = root.querySelector<HTMLElement>("[part~='trigger']")!
  const positioner = root.querySelector<HTMLElement>("[part~='positioner']")!
  const content = root.querySelector<HTMLElement>("[part~='content']")!
  const closeButton = root.querySelector<HTMLElement>("[part~='close']")
  const abort = new AbortController()
  let open = false
  let modal = initialModal
  let releaseLayer: VoidFunction | undefined
  let stopPosition: VoidFunction | undefined
  let layerAbort: AbortController | undefined
  let focusTimer: ReturnType<typeof setTimeout> | undefined
  let insidePress: Event | null = null
  let insideFocus: Event | null = null

  syncTopLayerFallback(positioner)

  const layer: OverlayLayer = {
    element,
    surface: positioner,
    doc: element.ownerDocument,
    modal,
    focusContainer: content,
    dismissOnOutsidePress: true,
    dismissOnFocusOut: !modal,
    containsPress(event) {
      return event === insidePress || event.composedPath().includes(element)
    },
    containsFocus(event) {
      if (event === insideFocus) return true
      const target = (event.composedPath()[0] as Node | undefined) ?? (event.target as Node | null)
      return isInFlatTree(target, element)
    },
    onDismiss(reason) {
      setOpen(false, reason, true)
    },
    onAncestorClose() {
      setOpen(false, "ancestor-close", true)
    },
  }

  function syncScrollLock() {
    if (open && modal) lockNativeDialogScroll(element)
    else releaseNativeDialogScrollLock(element)
  }

  function containModalFocus() {
    if (!open || !modal) return
    const active = resolveLayerActiveElement(element, content)
    if (active && isInFlatTree(active, element)) return
    ;(nextTabbable(content) ?? content).focus({ preventScroll: true })
  }

  function setOpen(next: boolean, reason: DismissReason = "programmatic", notify = true): boolean {
    if (next === open) return open

    if (next) {
      if (isInsideClosingAncestor(element)) return open
      if (!showTopLayerPopover(positioner, trigger)) return open
      open = true
      if (positioner.hasAttribute("data-popover-fallback")) {
        // Make fallback-mode content visible before containModalFocus() runs
        // synchronously (before reactive data-state attributes flush).
        positioner.setAttribute("data-state", "open")
        content.setAttribute("data-state", "open")
      }
      clearTimeout(focusTimer)
      focusTimer = undefined
      releaseLayer?.()
      layerAbort?.abort()
      stopPosition?.()
      stopPosition = undefined
      insidePress = null
      insideFocus = null

      layer.modal = modal
      layer.dismissOnFocusOut = !modal
      layerAbort = new AbortController()
      // Mark events that pass through the host so popovers inside closed shadow
      // roots still recognize inside presses and focus moves (#297, #514).
      element.addEventListener(
        "pointerdown",
        (event) => {
          insidePress = event
        },
        { signal: layerAbort.signal },
      )
      element.addEventListener(
        "focusin",
        (event) => {
          insideFocus = event
        },
        { signal: layerAbort.signal },
      )
      releaseLayer = registerOverlayLayer(layer)
      syncScrollLock()
      if (supportsCssAnchorPositioning()) {
        clearFallbackPosition(positioner)
      } else {
        stopPosition = positionBelowTriggerFallback(trigger, positioner)
      }
      containModalFocus()
    } else {
      open = false
      clearTimeout(focusTimer)
      focusTimer = undefined
      releaseLayer?.()
      releaseLayer = undefined
      layerAbort?.abort()
      layerAbort = undefined
      // Stop scroll/resize observers without wiping inline fallback coordinates
      // so exit transitions fade out in place instead of jumping.
      stopPosition?.()
      stopPosition = undefined
      insidePress = null
      insideFocus = null
      syncScrollLock()
      closeDescendantLayers(element)
      if (positioner.hasAttribute("data-popover-fallback")) {
        positioner.setAttribute("data-state", "closed")
        content.setAttribute("data-state", "closed")
      }
      hideTopLayerPopover(positioner)

      if (reason === "escape-key" || reason === "close-button") {
        trigger.focus()
      } else if (reason === "outside-press") {
        const wasModal = modal
        // After an outside press on a non-modal popover, only take focus back
        // when nothing else took it (#298). Modal popovers consume outside
        // activation and always return focus to the trigger.
        focusTimer = setTimeout(() => {
          if (
            !open &&
            trigger.isConnected &&
            (wasModal || shouldRestoreFocusAfterOutsidePress(element))
          ) {
            trigger.focus()
          }
        }, 0)
      }
    }

    // A close or focus listener may have switched it back by now.
    if (notify && open === next) onOpen(next)
    return open
  }

  trigger.addEventListener("click", () => setOpen(!open, "trigger", true), {
    signal: abort.signal,
  })
  closeButton?.addEventListener("click", () => setOpen(false, "close-button", true), {
    signal: abort.signal,
  })

  if (initialOpen) setOpen(true, "programmatic", false)

  return {
    /** Current actual open state after initialization or updates. */
    isOpen() {
      return open
    },
    /** Opens or closes without reporting it, for an `.open` write; returns the result. */
    setOpen(next: boolean) {
      const returnFocus = open && !next && hasFocusInside(element, content)
      setOpen(next, "programmatic", false)
      if (returnFocus && !open) trigger.focus()
      return open
    },
    syncModal(next: boolean) {
      modal = next
      layer.modal = next
      layer.dismissOnFocusOut = !next
      syncScrollLock()
      containModalFocus()
    },
    destroy() {
      clearTimeout(focusTimer)
      abort.abort()
      layerAbort?.abort()
      releaseLayer?.()
      stopPosition?.()
      clearFallbackPosition(positioner)
      releaseNativeDialogScrollLock(element)
      closeDescendantLayers(element)
      hideTopLayerPopover(positioner)
    },
  }
}
