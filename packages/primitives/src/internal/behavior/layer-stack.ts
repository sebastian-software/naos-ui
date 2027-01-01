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
const shadowListeners = new WeakMap<ShadowRoot, { count: number; stop: VoidFunction }>()
const handledFocusEvents = new WeakSet<Event>()
const handledPointerEvents = new WeakSet<Event>()
const deferredPointerDowns = new WeakSet<Event>()
const closingAncestors = new Set<HTMLElement>()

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

/** Whether `element` is on the page, as opposed to inside something hidden. */
function isRendered(element: Element): boolean {
  let current: Element | null = element
  // With `display: contents` it has no box of its own, so its parent decides.
  while (current && current.checkVisibility?.() === false) {
    if (getComputedStyle(current).display !== "contents") return false
    const parent: Node | null = current.assignedSlot ?? current.parentNode
    current = parent instanceof ShadowRoot ? parent.host : (parent as Element | null)
  }
  return true
}

/**
 * The layers open in `doc`, innermost last. Something around an overlay can
 * hide it without closing it, such as a closed native dialog. Until it's back
 * on the page, it must not take keys, presses or focus (#659).
 */
function renderedLayers(doc: Document): OverlayLayer[] {
  return openLayers.filter((layer) => layer.doc === doc && isRendered(layer.element))
}

function drillActiveElement(root: Document | ShadowRoot): Element | null {
  let active = root.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  return active
}

/** The deepest focused element across open shadow roots from `doc`. */
export function deepActiveElement(doc: Document): Element | null {
  return drillActiveElement(doc)
}

/**
 * Resolves the focused element for an overlay layer, checking the overlay's
 * own shadow root and enclosing shadow roots first so focus inside closed
 * shadow roots is resolved accurately instead of stopping at a closed host.
 */
export function resolveLayerActiveElement(
  element: HTMLElement,
  focusContainer?: HTMLElement | null,
): Element | null {
  const containerRoot = focusContainer?.getRootNode()
  if (containerRoot instanceof ShadowRoot) {
    const inside = drillActiveElement(containerRoot)
    if (inside) return inside
  }
  if (element.shadowRoot) {
    const inside = drillActiveElement(element.shadowRoot)
    if (inside) return inside
  }
  for (const root of enclosingShadowRoots(element)) {
    const active = drillActiveElement(root)
    if (active && active !== element) return active
  }
  return drillActiveElement(element.ownerDocument)
}

/**
 * Whether focus is inside `container`, slots and shadow roots included. An
 * overlay checks it before it hides its content, which would lose that focus.
 * `:focus-within` also sees content forwarded through a closed shadow root, but
 * doesn't match while the window is in the background.
 */
export function hasFocusInside(element: HTMLElement, container: HTMLElement): boolean {
  return (
    container.matches(":focus-within") ||
    isInFlatTree(resolveLayerActiveElement(element, container), container)
  )
}

function isClosedPopover(element: HTMLElement): boolean {
  if (!element.hasAttribute("popover")) return false
  if (typeof element.showPopover === "function") {
    try {
      return !element.matches(":popover-open")
    } catch {
      return true
    }
  }
  return (
    element.hasAttribute("data-popover-fallback") && element.getAttribute("data-state") !== "open"
  )
}

/** Whether the attributes alone rule out everything inside `element`. */
function isSubtreeSkipped(element: HTMLElement): boolean {
  return (
    Boolean(element.hidden) ||
    element.hasAttribute("inert") ||
    (element instanceof HTMLDialogElement && !element.open) ||
    isClosedPopover(element)
  )
}

function isElementVisible(element: HTMLElement): boolean {
  if (element.closest("[hidden], [inert]")) return false
  // Without `checkVisibility()` (Safari before 17.4, happy-dom) only attributes count.
  return element.checkVisibility?.({ visibilityProperty: true }) !== false
}

/**
 * Elements inside `container` that Tab could reach, in flat-tree order (slots
 * and shadow roots included). Hidden, inert, and closed `<dialog>` /
 * `[popover]` subtrees are left out, but styles aren't read here: in a large
 * form that costs more than everything else a key press does.
 */
function tabCandidates(container: Node): HTMLElement[] {
  const result = new Set<HTMLElement>()

  const visit = (node: Node) => {
    if (node instanceof HTMLSlotElement) {
      const assigned = node.assignedNodes({ flatten: true })
      const children = assigned.length > 0 ? assigned : Array.from(node.childNodes)
      for (const child of children) visit(child)
      return
    }
    if (node instanceof HTMLElement) {
      if (isSubtreeSkipped(node)) return
      if (node.matches(focusableSelector) && node.tabIndex >= 0) result.add(node)
      if (node.shadowRoot) {
        for (const child of node.shadowRoot.childNodes) visit(child)
        return
      }
    }
    for (const child of node.childNodes) visit(child)
  }

  visit(container)
  return [...result]
}

/**
 * The visible element inside `container` that Tab (or Shift+Tab) reaches from
 * `from`, starting over at the other end. Without `from` in the container it's
 * the first (or last) one.
 */
export function nextTabbable(
  container: Node,
  from: Element | null = null,
  backwards = false,
): HTMLElement | undefined {
  const candidates = tabCandidates(container)
  const count = candidates.length
  const step = backwards ? -1 : 1
  const start = candidates.indexOf(from as HTMLElement)
  let index = start < 0 && backwards ? count : start
  for (let tried = 0; tried < count; tried += 1) {
    index += step
    const candidate = candidates[(index + count) % count]!
    if (isElementVisible(candidate)) return candidate
  }
  return undefined
}

/** Returns all enclosing shadow roots for `element` (innermost first). */
function enclosingShadowRoots(element: Element): ShadowRoot[] {
  const roots: ShadowRoot[] = []
  let current: Node | null = element.getRootNode()
  while (current instanceof ShadowRoot) {
    roots.push(current)
    current = current.host.getRootNode()
  }
  return roots
}

/**
 * Whether `event` descending through `scope` will still visit an inner
 * enclosing shadow root of `element` that sits strictly inside `scope`.
 * Deferring lets the innermost shadow root listener see the un-retargeted target.
 */
function hasInnerEnclosingRootInPath(
  element: Element,
  scope: Document | ShadowRoot,
  path: EventTarget[],
): boolean {
  for (const root of enclosingShadowRoots(element)) {
    if (root === scope) break
    if (root.mode === "open" ? path.includes(root) : path.includes(root.host)) return true
  }
  return false
}

/**
 * Installs a one-shot capture click suppressor on `win` for primary pointer
 * presses that dismissed a modal overlay, so the matching click cannot activate
 * an outside button/link. Auto-disarms after `pointerup`, `pointercancel`,
 * `pointerdown`, or `keydown`, and never suppresses keyboard clicks.
 */
function armClickSwallow(win: Window): void {
  const abort = new AbortController()
  let disarmTimer: ReturnType<typeof setTimeout> | undefined
  const cleanup = () => {
    clearTimeout(disarmTimer)
    abort.abort()
  }
  win.addEventListener(
    "click",
    (event) => {
      const isPointerClick =
        event.detail > 0 || ("pointerType" in event && (event as PointerEvent).pointerType !== "")
      cleanup()
      if (!isPointerClick) return
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    { capture: true, signal: abort.signal },
  )
  win.addEventListener(
    "pointerup",
    () => {
      clearTimeout(disarmTimer)
      disarmTimer = setTimeout(cleanup, 0)
    },
    { capture: true, signal: abort.signal },
  )
  win.addEventListener("pointercancel", cleanup, { capture: true, signal: abort.signal })
  win.addEventListener("pointerdown", cleanup, { capture: true, signal: abort.signal })
  win.addEventListener("keydown", cleanup, { capture: true, signal: abort.signal })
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

function handlePointerDown(
  doc: Document,
  event: PointerEvent,
  scope: Document | ShadowRoot,
  allowDefer = true,
): void {
  if (handledPointerEvents.has(event)) return
  const docLayers = renderedLayers(doc)
  if (docLayers.length === 0) return

  // If the event is descending into an inner enclosing shadow root of any open
  // layer, defer to that inner root's capture listener where `composedPath()`
  // sees the un-retargeted target (essential for nested closed shadow roots).
  if (allowDefer) {
    const path = event.composedPath()
    if (docLayers.some((layer) => hasInnerEnclosingRootInPath(layer.element, scope, path))) {
      deferredPointerDowns.add(event)
      return
    }
  } else if (!deferredPointerDowns.has(event)) {
    return
  }

  deferredPointerDowns.delete(event)
  handledPointerEvents.add(event)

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
    const win = doc.defaultView
    if (win && event.button === 0) armClickSwallow(win)
  }
  for (const layer of toDismiss) {
    layer.onDismiss("outside-press", event)
  }
}

function handleFocusIn(doc: Document, event: FocusEvent): void {
  if (handledFocusEvents.has(event)) return
  handledFocusEvents.add(event)

  const docLayers = renderedLayers(doc)
  if (docLayers.length === 0) return

  const target = (event.composedPath()[0] as Node | undefined) ?? (event.target as Node | null)
  const checkFocus = (candidate: OverlayLayer) =>
    candidate.containsFocus?.(event) ?? isInFlatTree(target, candidate.element)

  // If focus tried to escape outside a modal layer, pull it back inside.
  const topModal = docLayers.findLast((layer) => layer.modal && layer.focusContainer)
  if (topModal?.focusContainer) {
    const modalIndex = docLayers.indexOf(topModal)
    const insideModal = isInsideLayerOrDescendants(topModal, docLayers, modalIndex, checkFocus)
    if (!insideModal && !hasModalDialogAboveLayer(event, topModal)) {
      const first = nextTabbable(topModal.focusContainer)
      ;(first ?? topModal.focusContainer).focus({ preventScroll: true })
      return
    }
  }

  for (let i = docLayers.length - 1; i >= 0; i -= 1) {
    const layer = docLayers[i]!
    if (isInsideLayerOrDescendants(layer, docLayers, i, checkFocus)) {
      break
    }
    if (layer.dismissOnFocusOut) layer.onDismiss("focus-out", event)
  }
}

function attachShadowListeners(root: ShadowRoot, doc: Document): VoidFunction {
  const existing = shadowListeners.get(root)
  if (existing) {
    existing.count += 1
    return () => detachShadowListeners(root)
  }

  const abort = new AbortController()
  const { signal } = abort
  root.addEventListener("focusin", (event) => handleFocusIn(doc, event as FocusEvent), { signal })
  root.addEventListener(
    "pointerdown",
    (event) => handlePointerDown(doc, event as PointerEvent, root),
    { capture: true, signal },
  )

  shadowListeners.set(root, {
    count: 1,
    stop: () => abort.abort(),
  })
  return () => detachShadowListeners(root)
}

function detachShadowListeners(root: ShadowRoot): void {
  const entry = shadowListeners.get(root)
  if (!entry) return
  entry.count -= 1
  if (entry.count <= 0) {
    entry.stop()
    shadowListeners.delete(root)
  }
}

function attachDocumentListeners(doc: Document): VoidFunction {
  const existing = docListeners.get(doc)
  if (existing) {
    existing.count += 1
    return () => detachDocumentListeners(doc)
  }

  const abort = new AbortController()
  const { signal } = abort

  // Capture-phase Escape and Tab handling ensures only the topmost open overlay
  // dismisses and prevents ancestor non-modal dialogs or overlays from also
  // handling the same keypress.
  doc.addEventListener(
    "keydown",
    (event) => {
      if (event.defaultPrevented || event.isComposing) return
      const docLayers = renderedLayers(doc)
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
        event.preventDefault()
        const active = resolveLayerActiveElement(topModal.element, topModal.focusContainer)
        const next = nextTabbable(topModal.focusContainer, active, event.shiftKey)
        ;(next ?? topModal.focusContainer).focus()
      }
    },
    { capture: true, signal },
  )

  doc.addEventListener("pointerdown", (event) => handlePointerDown(doc, event, doc, true), {
    capture: true,
    signal,
  })
  // Safety net when a capture listener deferred for a closed shadow host whose
  // own padding (outside the closed shadow tree) was clicked.
  doc.addEventListener("pointerdown", (event) => handlePointerDown(doc, event, doc, false), {
    signal,
  })

  doc.addEventListener("focusin", (event) => handleFocusIn(doc, event), { signal })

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

/**
 * Registers an open overlay on the shared ordered layer stack: on top, but
 * below the overlays inside it in case one of them opened first.
 */
export function registerOverlayLayer(layer: OverlayLayer): VoidFunction {
  const existing = openLayers.indexOf(layer)
  if (existing !== -1) openLayers.splice(existing, 1)
  const inside = openLayers.findIndex((other) => isInFlatTree(other.element, layer.element))
  openLayers.splice(inside === -1 ? openLayers.length : inside, 0, layer)
  const stopDoc = attachDocumentListeners(layer.doc)
  const stopShadows = enclosingShadowRoots(layer.element).map((root) =>
    attachShadowListeners(root, layer.doc),
  )
  let released = false
  return () => {
    if (released) return
    released = true
    const index = openLayers.indexOf(layer)
    if (index !== -1) openLayers.splice(index, 1)
    for (const stop of stopShadows) stop()
    stopDoc()
  }
}

/** Whether `element` sits inside an ancestor overlay that is currently closing. */
export function isInsideClosingAncestor(element: HTMLElement): boolean {
  for (const ancestor of closingAncestors) {
    if (ancestor !== element && isInFlatTree(element, ancestor)) return true
  }
  return false
}

/**
 * Closes any open overlay layers nested inside `ancestor` in the flat tree
 * (deepest first), blocking child listeners from reopening themselves during
 * the cascade so closing a parent never leaves an invisible child open, holding
 * scroll lock, or consuming Escape.
 */
export function closeDescendantLayers(ancestor: HTMLElement): void {
  closingAncestors.add(ancestor)
  try {
    for (let pass = 0; pass < 16; pass += 1) {
      const descendants = openLayers
        .filter((layer) => layer.element !== ancestor && isInFlatTree(layer.element, ancestor))
        .reverse()
      if (descendants.length === 0) break
      for (const child of descendants) {
        child.onAncestorClose?.()
      }
    }
  } finally {
    closingAncestors.delete(ancestor)
  }
}
