import { isInFlatTree } from "./native-dialog.js"
import { shouldRestoreFocusAfterOutsidePress } from "./overlay.js"
import {
  hideTopLayerPopover,
  positionBelowTriggerFallback,
  showTopLayerPopover,
  supportsCssAnchorPositioning,
} from "./top-layer.js"

type DismissReason =
  "close-button" | "escape-key" | "focus-out" | "outside-press" | "programmatic" | "trigger"

type PopoverLayer = {
  close(reason: DismissReason): void
  doc: Document
  isInsideFocus(event: FocusEvent): boolean
  isInsidePress(event: PointerEvent): boolean
}

const openLayers: PopoverLayer[] = []
const docListeners = new WeakMap<Document, { count: number; stop: VoidFunction }>()

function attachDocumentListeners(doc: Document): VoidFunction {
  const existing = docListeners.get(doc)
  if (existing) {
    existing.count += 1
    return () => detachDocumentListeners(doc)
  }

  const abort = new AbortController()
  const { signal } = abort

  doc.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
      const top = openLayers.findLast((layer) => layer.doc === doc)
      if (!top) return
      event.preventDefault()
      top.close("escape-key")
    },
    { signal },
  )

  doc.addEventListener(
    "pointerdown",
    (event) => {
      const snapshot = openLayers.filter((layer) => layer.doc === doc).reverse()
      for (const layer of snapshot) {
        if (layer.isInsidePress(event)) break
        layer.close("outside-press")
      }
    },
    { signal },
  )

  doc.addEventListener(
    "focusin",
    (event) => {
      const snapshot = openLayers.filter((layer) => layer.doc === doc).reverse()
      for (const layer of snapshot) {
        if (layer.isInsideFocus(event)) break
        layer.close("focus-out")
      }
    },
    { signal },
  )

  docListeners.set(doc, {
    count: 1,
    stop: () => abort.abort(),
  })
  return () => detachDocumentListeners(doc)
}

function detachDocumentListeners(doc: Document): void {
  const entry = docListeners.get(doc)
  if (!entry) return
  entry.count -= 1
  if (entry.count <= 0) {
    entry.stop()
    docListeners.delete(doc)
  }
}

function registerPopoverLayer(layer: PopoverLayer): VoidFunction {
  const existing = openLayers.indexOf(layer)
  if (existing !== -1) openLayers.splice(existing, 1)
  openLayers.push(layer)
  const stopDoc = attachDocumentListeners(layer.doc)
  let released = false
  return () => {
    if (released) return
    released = true
    const index = openLayers.indexOf(layer)
    if (index !== -1) openLayers.splice(index, 1)
    stopDoc()
  }
}

type BindNativePopoverOptions = {
  element: HTMLElement
  initialOpen: boolean
  onOpen(open: boolean): void
  root: ParentNode
}

/**
 * Coordinates a native `[popover="manual"]` popover: top-layer promotion,
 * nested Escape isolation, outside-press and focus-out dismissal across shadow
 * roots, focus return, and JS positioning fallback when CSS Anchor Positioning
 * isn't supported.
 */
export function bindNativePopover({
  element,
  initialOpen,
  onOpen,
  root,
}: BindNativePopoverOptions) {
  const trigger = root.querySelector<HTMLElement>("[part~='trigger']")!
  const positioner = root.querySelector<HTMLElement>("[part~='positioner']")!
  const closeButton = root.querySelector<HTMLElement>("[part~='close']")
  const abort = new AbortController()
  let open = false
  let releaseLayer: VoidFunction | undefined
  let stopPosition: VoidFunction | undefined
  let layerAbort: AbortController | undefined
  let focusTimer: ReturnType<typeof setTimeout> | undefined
  let insidePress: Event | null = null
  let insideFocus: Event | null = null

  const layer: PopoverLayer = {
    doc: element.ownerDocument,
    isInsidePress(event) {
      return event === insidePress || event.composedPath().includes(element)
    },
    isInsideFocus(event) {
      if (event === insideFocus) return true
      const target = (event.composedPath()[0] as Node | undefined) ?? (event.target as Node | null)
      return isInFlatTree(target, element)
    },
    close(reason) {
      setOpen(false, reason, true)
    },
  }

  function setOpen(next: boolean, reason: DismissReason = "programmatic", notify = true): boolean {
    if (next === open) return open
    open = next
    clearTimeout(focusTimer)
    focusTimer = undefined
    releaseLayer?.()
    releaseLayer = undefined
    layerAbort?.abort()
    layerAbort = undefined
    stopPosition?.()
    stopPosition = undefined
    insidePress = null
    insideFocus = null

    if (next) {
      showTopLayerPopover(positioner)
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
      releaseLayer = registerPopoverLayer(layer)
      if (!supportsCssAnchorPositioning()) {
        stopPosition = positionBelowTriggerFallback(trigger, positioner)
      }
    } else {
      hideTopLayerPopover(positioner)
      if (reason === "escape-key" || reason === "close-button") {
        trigger.focus()
      } else if (reason === "outside-press") {
        // After an outside press, only take focus back when nothing else took
        // it: a field the user clicked keeps its focus (#298).
        focusTimer = setTimeout(() => {
          if (!open && trigger.isConnected && shouldRestoreFocusAfterOutsidePress(element)) {
            trigger.focus()
          }
        }, 0)
      }
    }

    if (notify) onOpen(next)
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
    /** Opens or closes without reporting it, for an `.open` write; returns the result. */
    setOpen(next: boolean) {
      return setOpen(next, "programmatic", false)
    },
    destroy() {
      clearTimeout(focusTimer)
      abort.abort()
      layerAbort?.abort()
      releaseLayer?.()
      stopPosition?.()
      hideTopLayerPopover(positioner)
    },
  }
}
