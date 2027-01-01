import { boxOf, isHiddenList, syncSpacer, zoomOf } from "./dom.js"
import { scrollPadding, scrollState } from "./scroll-state.js"
import { computeVirtualSegments } from "./segments.js"
import { EXACT_PX, trackSpacing } from "./spacing.js"
import type {
  NaosVirtualDriver,
  NaosVirtualScrollAlign,
  NaosVirtualScrollToOptions,
  NaosVirtualSegment,
  NaosVirtualWindowDriverOptions,
} from "./types.js"

const DEFAULT_OVERSCAN = 5
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"
const PIN_END_THRESHOLD_PX = 2

function prefersReducedMotion(): boolean {
  if (typeof globalThis.matchMedia !== "function") return false
  try {
    return globalThis.matchMedia(REDUCED_MOTION_QUERY).matches
  } catch {
    return false
  }
}

/**
 * Binds a headless layout to document/window scrolling anchored at `container`.
 *
 * Exported independently from `containerDriver` so apps using container scrolling
 * never bundle window-scrolling code.
 */
export function windowDriver(
  container: HTMLElement,
  options: NaosVirtualWindowDriverOptions,
): NaosVirtualDriver<Window> {
  const { layout, onRange, signal } = options
  const anchor = options.anchor ?? "start"
  const baseOverscan =
    options.overscan !== undefined && Number.isFinite(options.overscan) && options.overscan >= 0
      ? Math.floor(options.overscan)
      : DEFAULT_OVERSCAN

  const win = (container.ownerDocument?.defaultView ?? globalThis.window) as Window
  const docEl = container.ownerDocument?.documentElement
  if (docEl?.style) {
    docEl.style.overflowAnchor = "none"
  }

  // Everything here is in pixels of the list. With CSS `zoom`, on the `<body>` for
  // example, client rects and the page are in other ones.
  let zoom = 1
  let rectZoom = 1
  const readY = (): number => win?.scrollY / zoom || 0
  const [getY, scrolled, isRunning, ended, redo] = scrollState(readY, maxDocumentScroll, () => zoom)
  const box = boxOf(container)
  /** A hidden list keeps its place, and must not scroll the page. */
  const isHidden = (): boolean => isHiddenList(container, box)

  let start = 0
  let end = 0
  let lastTotal = layout.total()
  let lastLeading = 0
  let viewportSize = 0
  // The `scroll-padding` keeps rows clear of a sticky header or footer.
  let padStart = 0
  let padEnd = 0
  let containerOffset = 0
  let lastScrollY = getY()
  let direction = 0
  let pinnedToEnd = anchor === "end"
  // How far below the list a pinned reader is, at the bottom of the page.
  let below = 0
  // Where a smooth jump to the end of the list goes.
  let endJump = NaN
  let pendingScrollY: number | null = null
  let scrollOverride: number | null = null
  let destroyed = Boolean(signal?.aborted)

  function isVirtualDisabled(): boolean {
    return (
      container.getAttribute?.("data-naos-virtual") === "off" ||
      docEl?.getAttribute?.("data-naos-virtual") === "off"
    )
  }

  /** Where row 0 starts in the document. */
  function measureOffset(): void {
    if (isHidden()) return
    const prev = containerOffset
    containerOffset = viewportSize === 0 ? 0 : listStart(false)
    // A scroll that waits for the render goes to a place in the list.
    if (pendingScrollY !== null) pendingScrollY += containerOffset - prev
    if (scrollOverride !== null) scrollOverride += containerOffset - prev
  }

  function measureGeometry(sameViewport = false): void {
    if (!sameViewport) [zoom, rectZoom] = zoomOf(box)
    viewportSize = win?.innerHeight / zoom || 0
    if (docEl && !sameViewport) [padStart, padEnd] = scrollPadding(docEl, viewportSize)
  }

  function computeRange(): readonly [number, number] {
    const count = layout.length()
    if (count === 0) return [0, 0]
    if (isVirtualDisabled()) return [0, count]
    if (viewportSize <= 0) {
      const limit = Math.min(count, Math.max(1, baseOverscan * 2))
      return anchor === "end" ? [count - limit, count] : [0, limit]
    }

    const scrollTop = Math.max(0, (scrollOverride ?? getY()) - containerOffset)
    const [visStart, visEnd] = layout.range(scrollTop, scrollTop + viewportSize)

    const sampleSize = layout.size(visStart < count ? visStart : count - 1) || 1
    const aheadCount = Math.max(baseOverscan, Math.ceil(viewportSize / 3 / sampleSize))
    const before = direction < 0 ? aheadCount : baseOverscan
    const after = direction < 0 ? baseOverscan : aheadCount

    return [Math.max(0, visStart - before), Math.min(count, visEnd + after)]
  }

  /** The scroll position that shows the end of the list. Negative if there is space left. */
  function listEnd(): number {
    return layout.total() + containerOffset - viewportSize + padEnd
  }

  /**
   * The furthest the document scrolls. The limit uses the scrolling element's
   * clientHeight: innerHeight includes a horizontal scrollbar, which would stop
   * short of the document end, and in quirks mode <body> (not <html>) carries
   * the viewport size. A null scrollingElement (quirks mode with a scrollable
   * <body>) leaves the limit unknown (`Infinity`); undefined means no support.
   */
  function maxDocumentScroll(): number {
    const doc = container.ownerDocument
    const scrollEl = doc?.scrollingElement === undefined ? docEl : doc.scrollingElement
    const viewport = scrollEl?.clientHeight || viewportSize * zoom
    return ((scrollEl?.scrollHeight ?? Infinity) - viewport) / zoom
  }

  /** Whether the list stays at its end: with `top` as the position, or as where a jump goes. */
  function updatePinEnd(top: number, isJump = false): void {
    const running = isRunning()
    if (anchor !== "end" || viewportSize <= 0 || isHidden()) return
    // Rows smaller than their estimate end the document before the layout.
    const domEnd = maxDocumentScroll()
    // A jump stops early when the end came closer on its way: the viewport grew,
    // or rows are smaller than their estimate.
    endJump = Math.min(endJump, domEnd)
    const arrived = !isJump && top > endJump - 1
    if (running && !isJump && !arrived) return
    // A jump renders other rows first. The page can be too short for the `scroll-padding`.
    const delta =
      top - Math.min(Math.max(0, listEnd()), Math.max(domEnd, isJump ? listEnd() - padEnd : 0))
    // Most pages have some space below the list. A reader at the bottom of the
    // page follows the list, too, but not one in the middle of a footer. A jump
    // that went there was too long: rows are smaller than their estimate.
    const atBottom =
      !arrived && delta > PIN_END_THRESHOLD_PX && top >= domEnd - PIN_END_THRESHOLD_PX
    const atEnd = atBottom || Math.abs(delta) <= PIN_END_THRESHOLD_PX
    // Readers leave the end by scrolling. New rows only move it away.
    const isBehind =
      pinnedToEnd &&
      !isJump &&
      !atEnd &&
      (delta < 0 ? top >= lastScrollY : below > 0 && top === lastScrollY)
    pinnedToEnd = arrived || ((atEnd || isBehind) && !running)
    if (!isBehind) below = atBottom ? top - listEnd() : 0
    endJump = atEnd && running ? top : NaN
    // Rows can have moved the end while a smooth jump was on its way there.
    if (isBehind || (arrived && (running || Math.abs(delta) > PIN_END_THRESHOLD_PX))) scheduleEnd()
  }

  function refreshOffset(): boolean {
    const prev = containerOffset
    measureOffset()
    if (containerOffset === prev) return false
    updatePinEnd(getY())
    return true
  }

  function syncRange(notify: boolean, checkMetrics = false, fromScroll = false): void {
    let [nextStart, nextEnd] = computeRange()
    if (fromScroll && (nextStart !== start || nextEnd !== end) && refreshOffset()) {
      ;[nextStart, nextEnd] = computeRange()
    }
    const nextTotal = layout.total()
    const nextLeading = nextStart < layout.length() ? layout.offset(nextStart) : nextTotal
    if (
      nextStart === start &&
      nextEnd === end &&
      (!checkMetrics || (nextTotal === lastTotal && Math.abs(nextLeading - lastLeading) <= 0.5))
    ) {
      return
    }
    start = nextStart
    end = nextEnd
    lastTotal = nextTotal
    lastLeading = nextLeading
    if (notify && !destroyed) onRange()
  }

  /**
   * Scrolls and returns whether that animates. Corrections never do, or the
   * rows would glide under CSS `scroll-behavior: smooth`.
   */
  function scrollWindowTo(top: number, behavior: ScrollBehavior = "instant"): boolean {
    const next = Math.max(0, top)
    if (typeof win?.scrollTo === "function") win.scrollTo({ top: next * zoom, behavior })
    return scrolled(next, behavior, docEl)
  }

  function applyPendingScroll(): void {
    // Content above the list can change in the same render.
    measureOffset()
    const target = pendingScrollY
    pendingScrollY = scrollOverride = null
    // A jump can have replaced it.
    if (destroyed || target === null || isHidden()) return
    // Without a `scrollend`, WebKit's smooth jump may be in its last frame. It
    // never fires one when it is stopped there.
    if (Math.abs(target - getY()) >= 1 || !isRunning(true)) scrollWindowTo(target)
    lastScrollY = getY()
    measurer?.onScroll(true)
    // Rows too far away until now didn't show their spacing, and it can have
    // changed in the same render.
    syncSpacing()
  }

  function schedulePostRenderScroll(targetY: number, afterFlush = false): void {
    const hadPending = pendingScrollY !== null
    pendingScrollY = scrollOverride = Math.max(0, targetY)
    if (hadPending) return
    queueMicrotask(afterFlush ? () => queueMicrotask(applyPendingScroll) : applyPendingScroll)
  }

  function scheduleEnd(afterFlush = false): void {
    schedulePostRenderScroll(listEnd() + below, afterFlush)
  }

  function targetOffsetForIndex(index: number, align: NaosVirtualScrollAlign): number | null {
    const currentY = scrollOverride ?? getY()
    const toStart = layout.offset(index) + containerOffset - padStart
    const toEnd = toStart + layout.size(index) - (viewportSize - padStart - padEnd)

    let target = align === "end" ? toEnd : align === "center" ? (toStart + toEnd) / 2 : toStart
    if (align === "nearest") {
      // The one in the middle, so the list scrolls no further than it has to. A row that
      // doesn't fit shows from the side it comes from, as in `scrollIntoView()`.
      target = [toStart, toEnd, currentY].sort((a, b) => a - b)[1]!
      if (target === currentY) return null
    }

    // Clamp to the document so a finished smooth scroll matches the recorded target.
    return Math.max(0, Math.min(maxDocumentScroll(), target))
  }

  /** Where an element is in the scrolled content; see `trackSpacing()`. */
  function measure(element: Element) {
    const { top, height } = element.getBoundingClientRect()
    return [
      top / rectZoom + readY(),
      Math.abs(top) < EXACT_PX && height / rectZoom,
      (element as HTMLElement).offsetHeight,
    ] as const
  }

  const hooks = {
    getScrollOffset: () => (scrollOverride ?? getY()) - containerOffset,
    setScrollOffset(px: number) {
      if (pinnedToEnd) return scheduleEnd(true)
      const nextY = Math.max(0, px + containerOffset)
      // It counts from a scroll that still waits, and replaces that.
      pendingScrollY = scrollOverride = null
      scrollWindowTo(nextY)
      lastScrollY = getY()
      // The document isn't tall enough until the rows rendered again.
      if (Math.abs(lastScrollY - nextY) > 1) schedulePostRenderScroll(nextY, true)
    },
    getMaxScrollOffset: () => maxDocumentScroll() - containerOffset,
    getViewportSize: () => viewportSize,
    isPinnedToEnd: () => pinnedToEnd,
    isHidden,
    isRunning,
    targetOffsetForIndex(index: number, align: NaosVirtualScrollAlign) {
      const top = targetOffsetForIndex(index, align)
      return top === null ? null : top - containerOffset
    },
    // Moves outside the window can change spacers without moving the window.
    onLayoutChanged: () => {
      lastLeading = NaN
      syncRange(true, true)
    },
  }
  const [spacing, listStart, syncSpacing] = trackSpacing(
    container,
    box,
    layout,
    hooks,
    measure,
    measureOffset,
    syncSpacer,
  )
  const measurer = win && layout.bindMeasurer?.(win, hooks)

  function handleScroll(): void {
    if (destroyed) return
    redo(scrollWindowTo)
    scrollOverride = null
    const currentY = getY()
    if (currentY !== lastScrollY) direction = currentY > lastScrollY ? 1 : -1
    updatePinEnd(currentY)
    lastScrollY = currentY
    measurer?.onScroll()
    syncRange(true, false, true)
  }

  function handleScrollEnd(): void {
    if (destroyed || !ended()) return
    updatePinEnd(getY())
    measurer?.onScrollEnd()
    lastScrollY = getY()
    // Nothing reports a new `zoom`. A transform can have hidden it, too.
    if (rectZoom !== zoomOf(box)[1]) handleResize()
    if (refreshOffset()) syncRange(true)
    syncSpacing(start)
  }

  let resizeObserver: ResizeObserver | undefined

  function handleResize(entries?: unknown): void {
    if (destroyed) return
    const wasVisible = viewportSize
    const top = getY()
    // A reader in content below the list stays there.
    const isPast = top > Math.max(0, listEnd()) + below + PIN_END_THRESHOLD_PX
    // New rows resize the list while the reader scrolls. Only a ResizeObserver passes entries.
    measureGeometry(Array.isArray(entries))
    // A taller window moves the end up. WebKit on Linux ends a jump there, too.
    endJump -= Math.max(0, viewportSize - wasVisible)
    syncSpacing()
    measureOffset()
    if (pinnedToEnd && viewportSize > 0 && !isPast && !isHidden()) {
      // A reader who scrolled up just now stays. A taller viewport moves the end
      // up, and so do rows smaller than their estimate.
      const end = Math.min(listEnd() + below, maxDocumentScroll())
      if (wasVisible && top < lastScrollY && top < end - PIN_END_THRESHOLD_PX) {
        pinnedToEnd = false
      } else scheduleEnd(true)
    }
    syncRange(true, Boolean(measurer))
  }

  function destroy(): void {
    if (destroyed) return
    destroyed = true
    pendingScrollY = null
    scrollOverride = null
    win?.removeEventListener("scroll", handleScroll)
    win?.removeEventListener("scrollend", handleScrollEnd)
    win?.removeEventListener("resize", handleResize)
    resizeObserver?.disconnect()
    measurer?.destroy()
    signal?.removeEventListener("abort", destroy)
  }

  measureGeometry()
  measureOffset()
  syncRange(false)

  if (!destroyed && win) {
    win.addEventListener("scroll", handleScroll)
    win.addEventListener("scrollend", handleScrollEnd)
    win.addEventListener("resize", handleResize)
    if (anchor === "end" && globalThis.ResizeObserver) {
      // A list that shows again goes back to its end.
      resizeObserver = new ResizeObserver(handleResize)
      resizeObserver.observe(box)
    }
    signal?.addEventListener("abort", destroy, { once: true })
  }

  function anchorRange(): readonly [number, number] | undefined {
    const top = (scrollOverride ?? getY()) - containerOffset
    if (
      viewportSize > 0 &&
      !isRunning() &&
      (anchor === "end" ? !pinnedToEnd && top > -viewportSize : top >= 1) &&
      // Nobody reads a hidden list.
      !isHidden()
    ) {
      // From the first row with a pixel below a sticky header.
      return layout.range(top + padStart + 1, top + viewportSize)
    }
    return undefined
  }

  function setLength(count: number, shift = 0, at?: number): void {
    const held = shift !== 0 && anchorRange()
    const delta = layout.setLength(count, shift, at)
    // A scroll that waits goes to a row that isn't painted yet.
    queueMicrotask(() => {
      if (!destroyed) syncSpacing(scrollOverride === null ? start : undefined, true)
    })
    if (held) {
      schedulePostRenderScroll((scrollOverride ?? getY()) + delta)
    } else if (pinnedToEnd && count > 0 && viewportSize > 0) {
      scheduleEnd()
    }
    syncRange(false, Boolean(measurer))
  }

  function scrollToIndex(index: number, scrollOptions?: NaosVirtualScrollToOptions): void {
    const count = layout.length()
    if (count === 0) return
    const clamped = Math.max(0, Math.min(count - 1, Math.floor(index)))
    const align: NaosVirtualScrollAlign = scrollOptions?.align ?? "nearest"
    measureGeometry()
    refreshOffset()
    syncSpacing(start, true)
    const target = targetOffsetForIndex(clamped, align)
    if (target === null) return syncRange(true)

    // The jump replaces a scroll still waiting for the render, such as the
    // one that keeps a chat at its end.
    pendingScrollY = scrollOverride = null
    const requested = scrollOptions?.behavior ?? "auto"
    const behavior: ScrollBehavior =
      requested === "smooth" && prefersReducedMotion() ? "instant" : requested

    const smooth = scrollWindowTo(target, behavior)
    updatePinEnd(target, true)
    measurer?.onScrollTo(clamped, align, smooth)
    if (!smooth) lastScrollY = getY()
    syncRange(true)
  }

  return {
    get start() {
      return start
    },
    get end() {
      return end
    },
    get total() {
      return layout.total()
    },
    scroller: win,
    setLength,
    anchorRange,
    segments: (persistedIndices?: readonly number[]): NaosVirtualSegment[] =>
      computeVirtualSegments(layout, start, end, persistedIndices, spacing),
    observeRow: (element: Element, index: number) => measurer?.observe(element, index),
    unobserveRow: (element: Element) => measurer?.unobserve(element),
    scrollToIndex,
    measure: handleResize,
    destroy,
  }
}
