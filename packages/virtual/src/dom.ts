import type { NaosVirtualScrollerTarget } from "./types.js"

const SCROLLABLE_OVERFLOW = /auto|scroll|overlay/
// Any `contain` value other than `none`, or size containment from `container-type`.
const CONTAINED = /^(?!none )|size/

function isContained(element: Element): boolean {
  const style = getComputedStyle(element)
  return CONTAINED.test(`${style.contain} ${style.containerType}`)
}

function composedParent(node: Node): Node | null {
  const parent = node.parentNode
  return (parent?.nodeType === 11 && (parent as ShadowRoot).host) || parent
}

/**
 * The element whose box a list has. `<Show>` and sibling elements put the rows
 * into a `display: contents` wrapper, which has none: it never counts as
 * visible, and it never changes size.
 */
export function boxOf(list: Element): Element {
  let box: Node = list
  while (globalThis.getComputedStyle?.(box as Element).display === "contents") {
    box = composedParent(box)!
  }
  return box as Element
}

/**
 * Whether a list isn't rendered. One without a box of its own looks for it
 * again: a closed `<Show>` hides its wrapper, while `box`, from when that was
 * open, is around the `<Show>`.
 */
export function isHiddenList(list: Element, box: Element): boolean {
  return (box === list ? box : boxOf(list)).checkVisibility?.() === false
}

/**
 * How many pixels of the page a pixel of an element is, with the CSS `zoom` of
 * everything around it, and how many pixels of a client rect. That is the same,
 * except in Chrome before 128 and Safari before 26.4, where client rects are in
 * pixels of the element. `currentCSSZoom` doesn't tell them apart: WebKit on Linux
 * doesn't have it, and apps built for an older iOS have it with the old client rects.
 */
export function zoomOf(element: Element): [zoom: number, rectZoom: number] {
  let zoom = 1
  for (let node: Node | null = element; node?.nodeType === 1; node = composedParent(node)) {
    zoom *= +globalThis.getComputedStyle?.(node as Element).zoom || 1
  }
  return [
    zoom,
    zoom === 1 ||
    // Not exactly 1, because `offsetWidth` is rounded.
    Math.abs(element.getBoundingClientRect().width / (element as HTMLElement).offsetWidth - 1) <
      0.005
      ? 1
      : zoom,
  ]
}

/** The size of a box, to tell whether a ResizeObserver still has to report it. */
export function sizeOf(box: Element): string {
  const { offsetWidth, offsetHeight } = box as HTMLElement
  return `${offsetWidth} ${offsetHeight}`
}

/**
 * Whether `data-naos-virtual="off"` is set on the list, its scroller, or an
 * element between them. An unsized `overflow: auto` wrapper the driver moved
 * past still opts its list out (#521).
 */
export function isVirtualOff(container: Element, scroller: Element): boolean {
  let node: Node | null = scroller
  do {
    if ((node as Element).getAttribute?.("data-naos-virtual") === "off") return true
    node = node === scroller ? container : composedParent(node)
  } while (node && node !== scroller)
  return false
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
      // scrolls, so every row would render. While it holds a list taller than
      // two viewports without overflowing, it doesn't count (#341). A hidden
      // frame (no viewport height) keeps it. An inline list can report a tiny
      // `offsetHeight`; its client rect covers the rows inside it (#521).
      !(
        (node as Element).clientHeight >= (node as Element).scrollHeight &&
        Math.max(container.offsetHeight, container.getBoundingClientRect().height || 0) >
          2 * (doc?.defaultView?.innerHeight || Infinity)
      )
    ) {
      return node as HTMLElement
    }
    node = composedParent(node)
  }

  return (
    (doc?.scrollingElement as HTMLElement | null) ?? root ?? container.parentElement ?? container
  )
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
  let active = root.activeElement!
  if (active === container || !container.contains(active)) return null
  while (active.parentElement !== container) active = active.parentElement!
  return active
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
  const stop = (): void => {
    row.removeEventListener("focusout", handleFocusOut)
    signal?.removeEventListener("abort", stop)
  }
  const handleFocusOut = (event: Event): void => {
    const related = (event as FocusEvent).relatedTarget as Node | null
    if (row.contains(related)) return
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
    const table = container.matches("tbody,table")
    const item = container.matches("ul,ol,menu")
    spacer = document.createElement(table ? "tr" : item ? "li" : "div")
    // Rows ignore padding and margin, and only list items have a list style. In
    // a flex column the spacer would shrink.
    spacer.style.cssText =
      "flex:none;padding:0;margin:0;border:0;list-style:none;pointer-events:none"
    if (table) {
      const td = document.createElement("td")
      td.style.cssText = spacer.style.cssText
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
    const item = container.matches("ul,ol,menu")
    spacer = document.createElement(item ? "li" : "div")
    // Between inline-block rows it has to be one too. In a flex or grid
    // container `display` makes no difference. A style for all items must not
    // make it a snap position.
    spacer.style.cssText =
      "display:inline-block;flex:none;padding:0;margin:0;border:0;list-style:none;pointer-events:none;scroll-snap-align:none"
    if (item) spacer.setAttribute("role", "presentation")
    spacer.setAttribute("aria-hidden", "true")
    spacer.setAttribute("data-naos-virtual-spacer", "")
  }
  spacer.style.inlineSize = `${size > 0 ? size : 0}px`
  return spacer
}
