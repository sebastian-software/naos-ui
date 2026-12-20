import type { NaosVirtualScrollerTarget } from "./types.js"

const SCROLLABLE_OVERFLOW = /^(auto|scroll|overlay)$/
// Any `contain` value other than `none`, or size containment from `container-type`.
const CONTAINED = /^(?!none )|size/

function isContained(element: Element): boolean {
  const style = getComputedStyle(element)
  return CONTAINED.test(`${style.contain} ${style.containerType}`)
}

function composedParent(node: Node): Node | null {
  const parent = node.parentNode
  if (parent && parent.nodeType === 11 && "host" in parent) {
    return (parent as ShadowRoot).host
  }
  return parent
}

/**
 * Resolves the vertical scrollport for a list container. When `target === "parent"`,
 * walks the composed tree (crossing ShadowRoot boundaries via `ShadowRoot.host`)
 * to find the nearest scrolling ancestor. When no ancestor below the root scrolls
 * (including a `<body>` whose overflow propagates to the viewport), returns the
 * document's scrolling element so the list follows document scrolling.
 */
export function resolveScroller(
  container: HTMLElement,
  target: NaosVirtualScrollerTarget = "parent",
): HTMLElement {
  if (typeof target !== "string") return target
  if (target === "self") return container

  const doc = container.ownerDocument
  const root = doc?.documentElement
  let node = composedParent(container)
  while (node && node !== root) {
    if (
      node.nodeType === 1 &&
      SCROLLABLE_OVERFLOW.test(getComputedStyle(node as Element).overflowY) &&
      // `<body>` overflow propagates to the viewport unless the root sets its own
      // overflow on either axis or either element has containment; then
      // `<body>` scrolls itself.
      !(
        node === doc?.body &&
        getComputedStyle(root!).overflow === "visible" &&
        !isContained(root!) &&
        !isContained(node as Element)
      ) &&
      // Without a height, an `overflow: auto` box grows with its rows and never
      // scrolls, so every row would render. Taller than two viewports and
      // still not overflowing, it doesn't count (#341). A hidden frame (no
      // viewport height) keeps it.
      !(
        (node as Element).clientHeight >= (node as Element).scrollHeight &&
        (node as Element).clientHeight > (2 * globalThis.innerHeight || Infinity)
      )
    ) {
      return node as HTMLElement
    }
    node = composedParent(node)
  }

  return root
    ? ((doc.scrollingElement as HTMLElement | null) ?? root)
    : (container.parentElement ?? container)
}

/**
 * Resolves a horizontal scrollport for inline-axis lists and grid columns.
 */
export function resolveHorizontalScroller(
  container: HTMLElement,
  target: NaosVirtualScrollerTarget = "parent",
): HTMLElement {
  if (typeof target !== "string") return target
  if (target === "self") return container

  let node = composedParent(container)
  while (node) {
    if (node.nodeType === 1) {
      const element = node as HTMLElement
      if (typeof getComputedStyle === "function") {
        if (SCROLLABLE_OVERFLOW.test(getComputedStyle(element).overflowX)) return element
      }
    }
    node = composedParent(node)
  }

  return container.parentElement ?? container
}

/**
 * Returns the direct child row of `container` that currently contains focus.
 *
 * Uses `container.getRootNode().activeElement`, which automatically retargets
 * focus from nested open AND closed Shadow Roots into `container`'s tree scope
 * without piercing Shadow DOM.
 */
export function resolveFocusedChild(container: Element): Element | null {
  const root = container.getRootNode() as Document | ShadowRoot
  let active = root.activeElement
  if (!active || active === container || !container.contains(active)) return null
  while (active.parentElement && active.parentElement !== container) {
    active = active.parentElement
  }
  return active.parentElement === container ? active : null
}

/**
 * Watches a focused row pinned outside the active window and invokes `onLeave`
 * once focus moves outside that row.
 */
export function watchPinnedFocusOut(
  row: Element,
  onLeave: () => void,
  signal?: AbortSignal,
): () => void {
  let active = true
  const stop = (): void => {
    if (!active) return
    active = false
    row.removeEventListener("focusout", handleFocusOut)
    signal?.removeEventListener("abort", stop)
  }
  const handleFocusOut = (event: Event): void => {
    const related = (event as FocusEvent).relatedTarget as Node | null
    if (related && row.contains(related)) return
    stop()
    onLeave()
  }
  row.addEventListener("focusout", handleFocusOut)
  signal?.addEventListener("abort", stop, { once: true })
  return stop
}

/**
 * Creates or updates an `aria-hidden` flow spacer compatible with `<tbody>`,
 * `<ul>`/`<ol>`, and generic containers.
 */
export function syncSpacer(
  container: Element,
  existing: HTMLElement | undefined,
  size: number,
): HTMLElement {
  let spacer = existing
  if (!spacer) {
    const tag = container.tagName
    const table = tag === "TBODY" || tag === "TABLE"
    const item = tag === "UL" || tag === "OL"
    spacer = document.createElement(table ? "tr" : item ? "li" : "div")
    // Rows ignore padding and margin, and only list items have a list style.
    spacer.style.cssText = "padding:0;margin:0;border:0;list-style:none;pointer-events:none"
    if (table) {
      const td = document.createElement("td")
      td.style.cssText = "padding:0;border:0"
      spacer.append(td)
    }
    if (item) spacer.setAttribute("role", "presentation")
    spacer.setAttribute("aria-hidden", "true")
    spacer.setAttribute("data-naos-virtual-spacer", "")
  }

  const px = `${size > 0 ? size : 0}px`
  if (spacer.tagName === "TR") {
    const cell = spacer.firstElementChild as HTMLElement | null
    if (cell) cell.style.height = px
  } else {
    spacer.style.blockSize = px
  }
  return spacer
}

/**
 * Creates or updates an `aria-hidden` inline-axis spacer for horizontal
 * virtualized strips and virtualized grid columns.
 */
export function syncHorizontalSpacer(
  container: Element,
  existing: HTMLElement | undefined,
  size: number,
): HTMLElement {
  let spacer = existing
  if (!spacer) {
    const tag = container.tagName
    spacer = document.createElement(tag === "UL" || tag === "OL" ? "li" : "div")
    if (spacer.tagName === "LI") {
      spacer.setAttribute("role", "presentation")
      spacer.style.listStyle = "none"
    }
    spacer.setAttribute("aria-hidden", "true")
    spacer.setAttribute("data-naos-virtual-spacer", "")
    spacer.style.padding = "0"
    spacer.style.margin = "0"
    spacer.style.border = "0"
    spacer.style.pointerEvents = "none"
    spacer.style.flexShrink = "0"
  }
  spacer.style.inlineSize = size > 0 ? `${size}px` : "0px"
  return spacer
}
