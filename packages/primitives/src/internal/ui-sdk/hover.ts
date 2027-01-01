import { position } from "@ui-sdk/core"
import {
  closeDescendantLayers,
  isInsideClosingAncestor,
  registerOverlayLayer,
} from "../behavior/layer-stack.js"
import { isInFlatTree } from "../behavior/native-dialog.js"
import {
  hideTopLayerPopover,
  showTopLayerPopover,
  supportsCssAnchorPositioning,
  syncTopLayerFallback,
} from "../behavior/top-layer.js"
import { primitiveId } from "./id.js"

type Options = {
  element: HTMLElement
  root: ParentNode
  kind: "tooltip" | "hover-card"
  initialOpen: boolean
  openDelay: number
  closeDelay: number
  onOpen(open: boolean): void
}

export function bindHover({
  element,
  root,
  kind,
  initialOpen,
  openDelay,
  closeDelay,
  onOpen,
}: Options) {
  const trigger = root.querySelector<HTMLElement>("[part~='trigger']")!
  const content = root.querySelector<HTMLElement>("[part~='content']")!
  const positioner = root.querySelector<HTMLElement>("[part~='positioner']")!
  const abort = new AbortController()
  let open = false
  let stopLayer: VoidFunction | undefined
  let layerAbort: AbortController | undefined
  let insidePress: Event | null = null
  let stopPosition: VoidFunction | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: boolean | undefined
  syncTopLayerFallback(positioner)
  function cancelTimer() {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    pending = undefined
  }
  const disabled = () => element.hasAttribute("disabled")
  content.id = primitiveId(kind) + "-content"
  if (kind === "tooltip") content.setAttribute("role", "tooltip")
  else content.setAttribute("data-scope", "hover-card")
  // The hover card is linked too, so assistive tech can reach it (#347).
  trigger.setAttribute("aria-describedby", content.id)
  function setOpen(next: boolean, notify = true) {
    cancelTimer()
    if (next === open || (next && disabled())) return
    if (next) {
      if (isInsideClosingAncestor(element)) return
      if (!showTopLayerPopover(positioner, trigger)) return
      open = true
      stopLayer?.()
      layerAbort?.abort()
      stopPosition?.()
      stopLayer = undefined
      stopPosition = undefined
      insidePress = null
      layerAbort = new AbortController()
      element.addEventListener(
        "pointerdown",
        (event) => {
          insidePress = event
        },
        { signal: layerAbort.signal },
      )
      stopLayer = registerOverlayLayer({
        element,
        surface: positioner,
        doc: element.ownerDocument,
        modal: false,
        dismissOnOutsidePress: true,
        containsPress: (event) =>
          event === insidePress ||
          event.composedPath().includes(element) ||
          event.composedPath().includes(trigger),
        onDismiss: () => setOpen(false),
        onAncestorClose: () => setOpen(false, true),
      })
      if (!supportsCssAnchorPositioning()) {
        stopPosition = position(trigger, positioner, { side: "top", align: "center" })
      }
    } else {
      open = false
      stopLayer?.()
      layerAbort?.abort()
      stopPosition?.()
      stopLayer = undefined
      layerAbort = undefined
      stopPosition = undefined
      insidePress = null
      closeDescendantLayers(element)
      hideTopLayerPopover(positioner)
    }
    if (notify) onOpen(next)
  }
  function schedule(next: boolean) {
    if (pending === next) return
    cancelTimer()
    if (next === open || (next && disabled())) return
    const delay = Math.max(
      0,
      Number.isFinite(next ? openDelay : closeDelay) ? (next ? openDelay : closeDelay) : 0,
    )
    if (delay === 0) {
      setOpen(next)
      return
    }
    pending = next
    timer = setTimeout(() => setOpen(next), delay)
  }
  const openPointer = (event: PointerEvent) => {
    if (event.pointerType !== "touch") schedule(true)
  }
  trigger.addEventListener("pointerenter", openPointer, { signal: abort.signal })
  trigger.addEventListener("pointermove", openPointer, { signal: abort.signal })
  trigger.addEventListener("pointerleave", () => schedule(false), { signal: abort.signal })
  // Focus that moves between the trigger and the content keeps it open, so a
  // keyboard user can Tab into links in a hover card (#347).
  // Slotted content, even forwarded through another component's slot, counts
  // as inside; so does a pointer still resting on the trigger or the content.
  const staysInside = (event: FocusEvent) =>
    isInFlatTree(event.relatedTarget as Node | null, element) ||
    trigger.matches(":hover") ||
    content.matches(":hover")
  const closeOnFocusLeave = (event: FocusEvent) => {
    if (!staysInside(event)) schedule(false)
  }
  trigger.addEventListener("focus", () => schedule(true), { signal: abort.signal })
  trigger.addEventListener("blur", closeOnFocusLeave, { signal: abort.signal })
  content.addEventListener("focusin", () => schedule(true), { signal: abort.signal })
  content.addEventListener("focusout", closeOnFocusLeave, { signal: abort.signal })
  // Content shown on hover stays open while the pointer is over it, for
  // tooltips too (WCAG 2.2 SC 1.4.13, #306). The close delay lets the pointer
  // cross the gap between the trigger and the content.
  content.addEventListener("pointerenter", openPointer, { signal: abort.signal })
  content.addEventListener("pointerleave", () => schedule(false), { signal: abort.signal })
  if (initialOpen) setOpen(true, false)
  return {
    /** Current actual open state after initialization or updates. */
    isOpen() {
      return open
    },
    /** Opens or closes without reporting it, for an `.open` write; returns the result. */
    setOpen(next: boolean) {
      setOpen(next, false)
      return open
    },
    syncDisabled(blocked: boolean) {
      if (blocked) setOpen(false)
    },
    syncDelays(nextOpen: number, nextClose: number) {
      openDelay = nextOpen
      closeDelay = nextClose
    },
    destroy() {
      cancelTimer()
      abort.abort()
      layerAbort?.abort()
      stopLayer?.()
      stopPosition?.()
      closeDescendantLayers(element)
      hideTopLayerPopover(positioner)
    },
  }
}
