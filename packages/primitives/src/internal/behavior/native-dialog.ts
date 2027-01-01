/**
 * Opens a native dialog, or re-opens it after a reconnect. Removing an open
 * modal dialog from the document takes it out of the top layer but leaves its
 * `open` attribute set, so a plain `open` check isn't enough.
 */
export function showNativeDialog(dialog: HTMLDialogElement | null, modal: boolean) {
  if (!dialog?.isConnected) return
  const open = () => (modal ? dialog.showModal() : dialog.show())
  if (!dialog.open) return open()
  if (!modal || dialog.matches(":modal")) return
  reopening.add(dialog)
  try {
    dialog.close()
    open()
  } finally {
    reopening.delete(dialog)
  }
}

const reopening = new WeakSet<HTMLDialogElement>()

/** Opens or closes `dialog` to match `open`; does nothing when it already does. */
export function setNativeDialogOpen(
  dialog: HTMLDialogElement | null,
  open: boolean,
  modal: boolean,
) {
  if (open) showNativeDialog(dialog, modal)
  else if (dialog?.open) dialog.close()
}

/**
 * Whether a `beforetoggle` event belongs to a re-open after a reconnect. The
 * dialog stays open from the user's point of view, so it isn't a state change.
 */
export function isReopeningNativeDialog(dialog: HTMLDialogElement | null) {
  return !!dialog && reopening.has(dialog)
}

const SCROLL_LOCK = "data-naos-scroll-lock"
let scrollLockSheet: CSSStyleSheet | undefined
/** Hosts of the modal Naos dialogs that are open right now. */
const scrollLockHosts = new Set<Element>()

/**
 * A modal dialog doesn't stop the page behind it from scrolling, and the
 * dialog's shadow styles can't reach the document root. A document `:has()`
 * rule can't see into shadow roots either (#300), so the root element carries
 * the attribute itself while any modal Naos dialog is open (counted per host),
 * and one document-level rule hides its overflow. The host keeps the attribute
 * too, for styling. The scrollbar gutter is kept only when the page actually
 * had a scrollbar, so the layout doesn't shift either way.
 */
export function syncNativeDialogScrollLock(host: Element, dialog: HTMLDialogElement | null) {
  const locked = !!dialog?.isConnected && dialog.open && dialog.matches(":modal")
  if (!locked) {
    releaseNativeDialogScrollLock(host)
    return
  }
  lockNativeDialogScroll(host)
}

/**
 * Takes the scroll lock for `host` before its modal dialog shows: `toggle`,
 * which runs the sync above, only fires a task after the dialog is visible.
 * The next sync drops the lock again if the dialog didn't open as a modal.
 */
export function lockNativeDialogScroll(host: Element) {
  if (scrollLockHosts.has(host)) return
  if (!scrollLockSheet) {
    scrollLockSheet = new CSSStyleSheet()
    scrollLockSheet.replaceSync(
      `:root[${SCROLL_LOCK}] { overflow: hidden; }\n` +
        `:root[${SCROLL_LOCK}="gutter"] { scrollbar-gutter: stable; }`,
    )
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, scrollLockSheet]
  }
  const root = document.documentElement
  if (scrollLockHosts.size === 0) {
    root.setAttribute(SCROLL_LOCK, root.scrollHeight > root.clientHeight ? "gutter" : "")
  }
  scrollLockHosts.add(host)
  host.setAttribute(SCROLL_LOCK, root.getAttribute(SCROLL_LOCK) ?? "")
}

/** Drops the scroll lock `host` holds; the page scrolls again once none is left. */
export function releaseNativeDialogScrollLock(host: Element) {
  host.removeAttribute(SCROLL_LOCK)
  if (!scrollLockHosts.delete(host)) return
  if (scrollLockHosts.size === 0) document.documentElement.removeAttribute(SCROLL_LOCK)
}

/** The focused element, following open shadow roots down to the innermost one. */
function deepActiveElement(): Element | null {
  let active = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  return active
}

/** Whether `node` sits inside `container` in the flat tree, slots included. */
/** Whether `node` renders inside `container`, following slots and shadow hosts. */
export function isInFlatTree(node: Node | null, container: Node): boolean {
  while (node) {
    if (node === container) return true
    node =
      (node as Element).assignedSlot ??
      node.parentNode ??
      (node instanceof ShadowRoot ? node.host : null)
  }
  return false
}

/**
 * The browser returns focus to the element that had it before the dialog
 * opened. That can be nothing useful: Safari doesn't focus a button on click,
 * WebKit before Safari 27.3 sometimes skips the step, and a dialog that was
 * re-opened after a reconnect remembers no trigger. In those cases focus is
 * still on the body or inside the closed dialog, so move it to the trigger.
 */
export function restoreNativeDialogFocus(dialog: HTMLDialogElement, trigger: HTMLElement | null) {
  const active = deepActiveElement()
  if (!active || active === document.body || isInFlatTree(active, dialog)) trigger?.focus()
}

const interactive =
  "a[href], button, input, select, textarea, summary, [tabindex], [contenteditable], audio[controls], video[controls]"

/** Whether `element` or anything it renders is interactive, through slots and shadow roots. */
function isInteractive(element: Element): boolean {
  if (element.matches(interactive)) return true
  const forwarded = element instanceof HTMLSlotElement && element.assignedNodes().length > 0
  const children = forwarded ? element.assignedElements() : (element.shadowRoot ?? element).children
  return Array.from(children).some(isInteractive)
}

const watchedSlots = new WeakSet<HTMLSlotElement>()

/**
 * Keeps `aria-describedby` on a dialog or popover only while its body can serve
 * as the description. A short message can, but a form or other interactive
 * content would be read out as one long string (#347).
 *
 * The body is checked when its slot changes, and again right before `surface`
 * shows: a change deeper in the content fires no `slotchange`, and a screen
 * reader takes the description as soon as focus moves in (#660). Call it on
 * each connection, before anything opens.
 */
export function watchDialogDescription(
  root: ParentNode,
  dialog: HTMLElement,
  surface: HTMLElement = dialog,
) {
  const slot = root.querySelector<HTMLSlotElement>("#description > slot")!
  const check = () => {
    if (isInteractive(slot)) dialog.removeAttribute("aria-describedby")
    else dialog.setAttribute("aria-describedby", "description")
  }
  check()
  if (watchedSlots.has(slot)) return
  watchedSlots.add(slot)
  slot.addEventListener("slotchange", check)
  surface.addEventListener("beforetoggle", check)
}
