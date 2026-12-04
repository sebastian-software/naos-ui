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

/**
 * Whether a `beforetoggle` event belongs to a re-open after a reconnect. The
 * dialog stays open from the user's point of view, so it isn't a state change.
 */
export function isReopeningNativeDialog(dialog: HTMLDialogElement | null) {
  return !!dialog && reopening.has(dialog)
}

const SCROLL_LOCK = "data-naos-scroll-lock"
let scrollLockSheet: CSSStyleSheet | undefined

/**
 * A modal dialog doesn't stop the page behind it from scrolling, and the
 * dialog's shadow styles can't reach the document root. So the host carries an
 * attribute and one document-level rule hides the root overflow while any modal
 * Naos dialog is open. The scrollbar gutter is kept only when the page actually
 * had a scrollbar, so the layout doesn't shift either way.
 */
export function syncNativeDialogScrollLock(host: Element, dialog: HTMLDialogElement | null) {
  const locked = !!dialog?.isConnected && dialog.open && dialog.matches(":modal")
  if (!locked) {
    host.removeAttribute(SCROLL_LOCK)
    return
  }
  if (host.hasAttribute(SCROLL_LOCK)) return
  if (!scrollLockSheet) {
    scrollLockSheet = new CSSStyleSheet()
    scrollLockSheet.replaceSync(
      `:root:has([${SCROLL_LOCK}]) { overflow: hidden; }\n` +
        `:root:has([${SCROLL_LOCK}="gutter"]) { scrollbar-gutter: stable; }`,
    )
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, scrollLockSheet]
  }
  const root = document.documentElement
  host.setAttribute(SCROLL_LOCK, root.scrollHeight > root.clientHeight ? "gutter" : "")
}

/** The focused element, following open shadow roots down to the innermost one. */
function deepActiveElement(): Element | null {
  let active = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  return active
}

/** Whether `node` sits inside `container` in the flat tree, slots included. */
function isInFlatTree(node: Node | null, container: Node): boolean {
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
