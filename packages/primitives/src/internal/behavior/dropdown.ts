import {
  closeDescendantLayers,
  hasFocusInside,
  isInsideClosingAncestor,
  registerOverlayLayer,
  type OverlayLayer,
} from "./layer-stack.js"
import { shouldRestoreFocusAfterOutsidePress } from "./overlay.js"

type BindDropdownOptions = {
  element: HTMLElement
  initialOpen: boolean
  onOpen(open: boolean): void
  root: ParentNode
}

/**
 * Coordinates a dropdown and its in-flow panel: the trigger, Escape and
 * outside presses through the shared overlay stack, and focus return. It joins
 * and leaves the stack in the same step that opens or closes it, so overlays
 * inside and around it that change in the same task see it there (#659).
 */
export function bindDropdown({ element, initialOpen, onOpen, root }: BindDropdownOptions) {
  const trigger = root.querySelector<HTMLElement>("[part~='trigger']")!
  const panel = root.querySelector<HTMLElement>("[part~='panel']")!
  const abort = new AbortController()
  let open = false
  let layerAbort: AbortController | undefined
  let releaseLayer: VoidFunction | undefined
  let focusTimer: ReturnType<typeof setTimeout> | undefined
  let insidePress: Event | null = null

  const layer: OverlayLayer = {
    element,
    surface: panel,
    doc: element.ownerDocument,
    modal: false,
    containsPress: (event) => event === insidePress || event.composedPath().includes(element),
    onDismiss(reason) {
      setOpen(false, reason === "escape-key")
      // After a press, wait for it to move focus, then take it back only when
      // nothing else took it: a field the user clicked keeps it (#298).
      if (reason !== "outside-press") return
      focusTimer = setTimeout(() => {
        if (!open && shouldRestoreFocusAfterOutsidePress(element)) trigger.focus()
      }, 0)
    },
    onAncestorClose: () => setOpen(false),
  }

  function leave() {
    clearTimeout(focusTimer)
    layerAbort?.abort()
    releaseLayer?.()
    insidePress = null
  }

  function setOpen(next: boolean, focusTrigger = false, notify = true) {
    if (next === open || (next && isInsideClosingAncestor(element))) return
    open = next
    // The next render sets it too, but the panel has to show right away: the
    // overlay stack skips hidden ones.
    panel.parentElement!.setAttribute("data-state", next ? "open" : "closed")
    leave()
    if (next) {
      layerAbort = new AbortController()
      // A document listener can't see the dropdown in the composed path when it
      // sits inside a closed shadow root, so mark presses that pass through it.
      element.addEventListener(
        "pointerdown",
        (event) => {
          insidePress = event
        },
        { signal: layerAbort.signal },
      )
      releaseLayer = registerOverlayLayer(layer)
    } else {
      closeDescendantLayers(element)
      if (focusTrigger && !open) trigger.focus()
    }
    // A close or focus listener may have switched it back by now.
    if (notify && open === next) onOpen(next)
  }

  trigger.addEventListener(
    "click",
    () => {
      // Safari doesn't focus a button on click; focus it so Escape closes
      // the panel after a mouse open (#308).
      trigger.focus({ preventScroll: true })
      setOpen(!open)
    },
    { signal: abort.signal },
  )

  setOpen(initialOpen, false, false)

  return {
    isOpen: () => open,
    /** Opens or closes without reporting it, for an `.open` write; returns the result. */
    setOpen(next: boolean) {
      setOpen(next, !next && hasFocusInside(element, panel), false)
      return open
    },
    destroy() {
      abort.abort()
      leave()
      closeDescendantLayers(element)
    },
  }
}
