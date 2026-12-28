import { isInFlatTree } from "./native-dialog.js"

export type OverlayDismissReason = "escape-key" | "focus-out" | "outside-press"

export type OverlayLayer = {
  element: HTMLElement
  doc: Document
  modal: boolean
  /** Element to trap Tab focus inside when `modal` is true. */
  focusContainer?: HTMLElement | null
  containsPress(event: PointerEvent): boolean
  containsFocus?(event: FocusEvent): boolean
  dismissOnOutsidePress?: boolean
  dismissOnFocusOut?: boolean
  onDismiss(reason: OverlayDismissReason, event?: Event): void
  onAncestorClose?(): void
}

const openLayers: OverlayLayer[] = []
const docListeners = new WeakMap<Document, { count: number; stop: VoidFunction }>()

const focusableSelector = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "iframe",
  "audio[controls]",
  "video[controls]",
  "[contenteditable]:not([contenteditable='false'])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ")

/** The deepest focused element across open shadow roots. */
function deepActiveElement(doc: Document): Element | null {
  let active = doc.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  return active
}

function isElementVisible(element: HTMLElement): boolean {
  if (element.hidden || element.closest("[hidden], [inert]")) return false
  const style = element.ownerDocument.defaultView?.getComputedStyle(element)
  if (!style) return true
  if (style.display === "none" || style.visibility === "hidden") return false
  return true
}

/** Collects tabbable elements inside `container` in flat-tree order (slots and shadow roots included). */
export function getFocusableElements(container: Node): HTMLElement[] {
  const result: HTMLElement[] = []
  const seen = new Set<HTMLElement>()

  const visit = (node: Node) => {
    if (node instanceof HTMLSlotElement) {
      const assigned = node.assignedNodes({ flatten: true })
      const children = assigned.length > 0 ? assigned : Array.from(node.childNodes)
      for (const child of children) visit(child)
      return
    }
    if (node instanceof HTMLElement) {
      if (node.hidden || node.hasAttribute("inert")) return
      if (node.matches(focusableSelector) && node.tabIndex >= 0 && isElementVisible(node)) {
        if (!seen.has(node)) {
          seen.add(node)
          result.push(node)
        }
      }
      if (node.shadowRoot) {
        for (const child of node.shadowRoot.childNodes) visit(child)
        return
      }
    }
    for (const child of node.childNodes) visit(child)
  }

  visit(container)
  return result
}

/**
 * Installs a one-shot capture click suppressor on `win` so a pointerdown that
 * dismissed a modal overlay cannot also activate an outside button/link.
 * Cleans itself up on the matching click or the next pointerdown/pointercancel.
 */
function armClickSwallow(win: Window): void {
  const abort = new AbortController()
  const cleanup = () => abort.abort()
  win.addEventListener(
    "click",
    (event) => {
      cleanup()
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    { capture: true, signal: abort.signal },
  )
  win.addEventListener("pointerdown", cleanup, { capture: true, signal: abort.signal })
  win.addEventListener("pointercancel", cleanup, { capture: true, signal: abort.signal })
}

function isInsideLayerOrDescendants(
  layer: OverlayLayer,
  layers: OverlayLayer[],
  index: number,
  check: (candidate: OverlayLayer) => boolean,
): boolean {
  if (check(layer)) return true
  for (let i = index + 1; i < layers.length; i += 1) {
    const candidate = layers[i]!
    if (isInFlatTree(candidate.element, layer.element) && check(candidate)) return true
  }
  return false
}

function hasModalDialogAboveLayer(event: Event, layer: OverlayLayer): boolean {
  for (const target of event.composedPath()) {
    if (
      target instanceof HTMLDialogElement &&
      target.open &&
      target.matches(":modal") &&
      !isInFlatTree(layer.element, target)
    ) {
      return true
    }
  }
  return false
}

function attachDocumentListeners(doc: Document): VoidFunction {
  const existing = docListeners.get(doc)
  if (existing) {
    existing.count += 1
    return () => detachDocumentListeners(doc)
  }

  const abort = new AbortController()
  const { signal } = abort
  const win = doc.defaultView

  // Capture-phase Escape handling ensures only the topmost open overlay
  // dismisses and prevents ancestor non-modal dialogs or overlays from also
  // handling the same Escape press.
  doc.addEventListener(
    "keydown",
    (event) => {
      if (event.defaultPrevented || event.isComposing) return
      const docLayers = openLayers.filter((layer) => layer.doc === doc)
      if (docLayers.length === 0) return

      if (event.key === "Escape") {
        const top = docLayers.at(-1)!
        if (hasModalDialogAboveLayer(event, top)) return
        event.preventDefault()
        event.stopImmediatePropagation()
        top.onDismiss("escape-key", event)
        return
      }

      if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const topModal = docLayers.findLast((layer) => layer.modal && layer.focusContainer)
        if (!topModal?.focusContainer) return
        if (hasModalDialogAboveLayer(event, topModal)) return
        const focusables = getFocusableElements(topModal.focusContainer)
        if (focusables.length === 0) {
          event.preventDefault()
          topModal.focusContainer.focus()
          return
        }
        const active = deepActiveElement(doc)
        const currentIndex = active instanceof HTMLElement ? focusables.indexOf(active) : -1
        event.preventDefault()
        const nextIndex = event.shiftKey
          ? currentIndex <= 0
            ? focusables.length - 1
            : currentIndex - 1
          : currentIndex < 0 || currentIndex >= focusables.length - 1
            ? 0
            : currentIndex + 1
        focusables[nextIndex]!.focus()
      }
    },
    { capture: true, signal },
  )

  // Bubble-phase pointerdown lets host-level markers run first (for overlays
  // inside closed shadow roots) while still canceling mousedown/focus and
  // arming a capture-phase click suppressor for modal overlays.
  doc.addEventListener(
    "pointerdown",
    (event) => {
      const docLayers = openLayers.filter((layer) => layer.doc === doc)
      if (docLayers.length === 0) return

      const toDismiss: OverlayLayer[] = []
      let consume = false
      for (let i = docLayers.length - 1; i >= 0; i -= 1) {
        const layer = docLayers[i]!
        if (isInsideLayerOrDescendants(layer, docLayers, i, (c) => c.containsPress(event))) {
          break
        }
        if (layer.modal) consume = true
        if (layer.dismissOnOutsidePress !== false) toDismiss.push(layer)
        if (layer.modal) break
      }

      if (consume) {
        event.preventDefault()
        if (win) armClickSwallow(win)
      }
      for (const layer of toDismiss) {
        layer.onDismiss("outside-press", event)
      }
    },
    { signal },
  )

  doc.addEventListener(
    "focusin",
    (event) => {
      const docLayers = openLayers.filter((layer) => layer.doc === doc)
      if (docLayers.length === 0) return

      // If focus tried to escape outside a modal layer, pull it back inside.
      const topModal = docLayers.findLast((layer) => layer.modal && layer.focusContainer)
      if (topModal?.focusContainer) {
        const modalIndex = docLayers.indexOf(topModal)
        const insideModal = isInsideLayerOrDescendants(
          topModal,
          docLayers,
          modalIndex,
          (c) => c.containsFocus?.(event) ?? isInFlatTree(event.target as Node | null, c.element),
        )
        if (!insideModal && !hasModalDialogAboveLayer(event, topModal)) {
          const focusables = getFocusableElements(topModal.focusContainer)
          ;(focusables[0] ?? topModal.focusContainer).focus()
          return
        }
      }

      for (let i = docLayers.length - 1; i >= 0; i -= 1) {
        const layer = docLayers[i]!
        if (
          isInsideLayerOrDescendants(
            layer,
            docLayers,
            i,
            (c) =>
              c.containsFocus?.(event) ??
              isInFlatTree(
                (event.composedPath()[0] as Node | undefined) ?? (event.target as Node | null),
                c.element,
              ),
          )
        ) {
          break
        }
        if (layer.dismissOnFocusOut) layer.onDismiss("focus-out", event)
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

/** Registers an open overlay on the shared ordered layer stack. */
export function registerOverlayLayer(layer: OverlayLayer): VoidFunction {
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

/**
 * Closes any open overlay layers nested inside `ancestor` in the flat tree
 * (deepest first), so closing a parent programmatically or via dismissal never
 * leaves invisible child layers open or registered.
 */
export function closeDescendantLayers(ancestor: HTMLElement): void {
  const descendants = openLayers
    .filter((layer) => layer.element !== ancestor && isInFlatTree(layer.element, ancestor))
    .reverse()
  for (const child of descendants) {
    child.onAncestorClose?.()
  }
}
