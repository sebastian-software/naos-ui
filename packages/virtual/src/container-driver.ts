import {
  boxOf,
  isHiddenList,
  isVirtualOff,
  resolveScroller,
  sizeOf,
  syncSpacer,
  zoomOf,
} from "./dom.js"
import { goesOn, scrollPadding, scrollState } from "./scroll-state.js"
import { computeVirtualSegments } from "./segments.js"
import { EXACT_PX, trackSpacing } from "./spacing.js"
import type {
  NaosVirtualDriver,
  NaosVirtualDriverOptions,
  NaosVirtualScrollAlign,
  NaosVirtualScrollToOptions,
  NaosVirtualSegment,
} from "./types.js"

const DEFAULT_OVERSCAN = 5
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"
const PIN_END_THRESHOLD_PX = 2

/**
 * Binds a headless layout to a vertically scrolling container element.
 *
 * - Reacts directly in the browser's frame-coalesced `scroll` step so range
 *   updates paint in the same frame instead of deferring an extra 16.7 ms.
 * - Applies direction-aware overscan (~1/3 viewport ahead of travel, fixed buffer behind).
 * - Disables native `overflow-anchor` on the resolved scroller.
 * - Delegates row measurement, jump correction, and iOS/smooth `scrollend`
 *   deferral to `layout.bindMeasurer` so fixed-size bundles pay zero overhead.
 * - Holds the reader's rows in place when `setLength()` is told how many rows
 *   changed above them, and supports `anchor: "end"` for chat/streaming.
 */
export function containerDriver(
  container: HTMLElement,
  options: NaosVirtualDriverOptions,
): NaosVirtualDriver<HTMLElement> {
  const { layout, onRange, signal, overscan } = options
  const isEnd = options.anchor === "end"
  const baseOverscan =
    overscan! >= 0 && overscan! < Infinity ? Math.floor(overscan!) : DEFAULT_OVERSCAN

  let scroller!: HTMLElement
  let events!: EventTarget
  // On the document, content after the list scrolls too: corrections clamp to
  // the DOM, while the "end" for `anchor: "end"` is the end of the list.
  let isRoot!: boolean
  function bind(next: HTMLElement): void {
    scroller = next
    next.style.overflowAnchor = "none"
    // The document's scrolling element scrolls the viewport: its scroll events
    // reach the window, which also reports viewport resizes. On an element the
    // extra `resize` listener never fires.
    const doc = next.ownerDocument
    events = (next === doc?.scrollingElement && doc.defaultView) || next
    isRoot = events !== next
  }
  const target = options.scroller ?? "parent"
  bind(resolveScroller(container, target))
  // Everything here is in pixels of the list. With CSS `zoom`, client rects are
  // in other ones, and so is the scroller if it's the page.
  let zoom = 1
  let rectZoom = 1
  const unit = (): number => (isRoot ? zoom : 1)
  const readTop = (): number => scroller.scrollTop / unit() || 0
  const maxTop = (): number => (scroller.scrollHeight - scroller.clientHeight) / unit()
  const [getTop, scrolled, isRunning, ended, redo] = scrollState(readTop, maxTop, () => zoom)
  const box = boxOf(container)
  /** A hidden list keeps its place, and must not scroll what's around it. */
  const isHidden = (): boolean => isHiddenList(container, box)

  let start = 0
  let end = 0
  let lastTotal = layout.total()
  let lastLeading = 0
  let checkedTotal = 0
  let viewportSize = 0
  // The `scroll-padding` keeps rows clear of a sticky header or footer.
  let padStart = 0
  let padEnd = 0
  // The size of the list when it was last reported.
  let boxSize = ""
  let containerOffset = 0
  let lastScrollTop = getTop()
  let direction = 0
  let pinnedToEnd = isEnd
  // Where a smooth jump to the end of the list goes.
  let endJump = NaN
  let pendingScrollTop: number | null = null
  let pendingBehavior: ScrollBehavior = "instant"
  let scrollOverride: number | null = null
  let destroyed = Boolean(signal?.aborted)

  function measureGeometry(sameViewport?: boolean): void {
    if (!sameViewport) [zoom, rectZoom] = zoomOf(box)
    // A `"self"` list that doesn't scroll has no viewport of its own.
    viewportSize =
      scroller === box &&
      globalThis.getComputedStyle &&
      /visible|clip/.test(getComputedStyle(scroller).overflowY)
        ? 0
        : scroller.clientHeight / unit() || 0
    if (!sameViewport)
      [padStart, padEnd] = scrollPadding(
        isRoot ? scroller.ownerDocument.documentElement : scroller,
        viewportSize,
      )
  }

  /** Where row 0 starts in the scroller. Content above it can change without a resize. */
  function measureOffset(): void {
    if (isHidden()) return
    const prev = containerOffset
    containerOffset = listStart(scroller === box)
    // A scroll that waits for the render goes to a place in the list.
    if (pendingScrollTop !== null) pendingScrollTop += containerOffset - prev
    if (scrollOverride !== null) scrollOverride += containerOffset - prev
  }

  function computeRange(): readonly [number, number] {
    const count = layout.length()
    if (!count) return [0, 0]
    if (isVirtualOff(container, scroller)) return [0, count]
    if (!viewportSize) {
      const limit = Math.min(count, baseOverscan * 2 || 1)
      return isEnd ? [count - limit, count] : [0, limit]
    }

    const scrollTop = Math.max(0, (scrollOverride ?? getTop()) - containerOffset)
    const [visStart, visEnd] = layout.range(scrollTop, scrollTop + viewportSize)

    const sampleSize = layout.size(Math.min(visStart, count - 1)) || 1
    const aheadCount = Math.max(baseOverscan, Math.ceil(viewportSize / 3 / sampleSize))
    const before = direction < 0 ? aheadCount : baseOverscan
    const after = direction < 0 ? baseOverscan : aheadCount

    return [Math.max(0, visStart - before), Math.min(count, visEnd + after)]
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

  /** Whether the list stays at its end: with `top` as the position, or as where a jump to `row` goes. */
  function updatePinEnd(top: number, row = -1): void {
    const isJump = row >= 0
    const running = isRunning()
    if (!isEnd || !viewportSize || pendingScrollTop === Infinity || isHidden()) return
    // Rows smaller than their estimate end the DOM before the layout. Firefox
    // reports the scroll of a growing viewport before its new size.
    const domEnd = maxTop()
    // A jump stops early when the end came closer on its way: the viewport grew,
    // or rows are smaller than their estimate.
    endJump = Math.min(endJump, domEnd)
    const arrived = !isJump && top > endJump - 1
    if (running && !isJump && !arrived) return
    // A jump renders other rows first, and can go on from the end of the list.
    const toRow =
      isJump && (isRoot || goesOn(layout, row, domEnd - top, viewportSize - padStart - padEnd))
    const delta = top - (toRow ? maxScroll() : Math.min(maxScroll(!isRoot), domEnd))
    const atEnd = (isRoot ? Math.abs(delta) : -delta) <= PIN_END_THRESHOLD_PX
    // Readers leave the end by scrolling up. New rows only move it away.
    const isBehind = pinnedToEnd && !isJump && delta < 0 && top >= lastScrollTop
    pinnedToEnd = arrived || ((atEnd || isBehind) && !running)
    endJump = atEnd && running ? top : NaN
    // Rows can have moved the end while a smooth jump was on its way there.
    if (pinnedToEnd && (running || !atEnd)) schedulePostRenderScroll(Infinity)
  }

  function refreshOffset(): boolean {
    // Nothing above the rows changes in a list that scrolls itself.
    const prev = containerOffset
    if (scroller !== container) measureOffset()
    if (containerOffset === prev) return false
    updatePinEnd(getTop())
    return true
  }

  /** Where the list ends, with the `scroll-padding` as far as there is content below the list. */
  function maxScroll(includeDom = false): number {
    const listMax = layout.total() + containerOffset - viewportSize
    const domMax = ((includeDom || padEnd) && scroller.scrollHeight / unit() - viewportSize) || 0
    return Math.max(0, listMax, includeDom ? domMax : Math.min(domMax, listMax + padEnd))
  }

  function settleScroll(top: number, afterFlush: boolean, behavior?: ScrollBehavior): void {
    const applied = getTop()
    if (Math.abs(applied - top) > 1) schedulePostRenderScroll(top, afterFlush, behavior)
    lastScrollTop = applied || top
  }

  /**
   * Scrolls and returns whether that animates. Corrections never do, or the
   * rows would glide under CSS `scroll-behavior: smooth`.
   */
  function scrollTo(top: number, behavior: ScrollBehavior = "instant"): boolean {
    // Without `Element.scrollTo` (jsdom), jump.
    if (scroller.scrollTo) scroller.scrollTo({ top: top * unit(), behavior })
    else scroller.scrollTop = top * unit()
    return scrolled(top, behavior, scroller)
  }

  function applyPendingScroll(): void {
    // Content above the list can change in the same render: a "loading" row
    // that goes away, or another list on the same scroller.
    if (scroller !== container) measureOffset()
    const target = pendingScrollTop
    pendingScrollTop = scrollOverride = null
    // A jump can have replaced it.
    if (destroyed || target === null || isHidden()) return
    const top = Math.min(maxScroll(!isRoot || target < Infinity), target)
    // Without a `scrollend`, WebKit's smooth jump may be in its last frame. It
    // never fires one when it is stopped there.
    if (Math.abs(top - getTop()) >= 1 || !isRunning(true)) scrollTo(top, pendingBehavior)
    lastScrollTop = getTop()
    measurer?.onScroll(true)
    // Rows too far away until now didn't show their spacing, and it can have
    // changed in the same render.
    syncSpacing()
  }

  function schedulePostRenderScroll(
    targetTop: number,
    afterFlush = false,
    behavior: ScrollBehavior = "instant",
  ): void {
    const next = Math.max(0, targetTop)
    pendingBehavior = behavior
    scrollOverride = next === Infinity ? maxScroll() : next
    if (pendingScrollTop === null)
      queueMicrotask(afterFlush ? () => queueMicrotask(applyPendingScroll) : applyPendingScroll)
    pendingScrollTop = next
  }

  function targetOffsetForIndex(index: number, align: NaosVirtualScrollAlign): number | null {
    const currentTop = scrollOverride ?? getTop()
    const toStart = layout.offset(index) + containerOffset - padStart
    const toEnd = toStart + layout.size(index) - (viewportSize - padStart - padEnd)

    let target = align === "end" ? toEnd : align === "center" ? (toStart + toEnd) / 2 : toStart
    if (align === "nearest") {
      // The one in the middle, so the list scrolls no further than it has to. A row that
      // doesn't fit shows from the side it comes from, as in `scrollIntoView()`.
      target = [toStart, toEnd, currentTop].sort((a, b) => a - b)[1]!
      if (target === currentTop) return null
    }

    return Math.max(0, Math.min(maxScroll(isRoot), target))
  }

  /** Where an element is in the scrolled content; see `trackSpacing()`. */
  function measure(element: Element) {
    const { top, height } = element.getBoundingClientRect()
    const viewportTop = isRoot
      ? 0
      : scroller.getBoundingClientRect().top / rectZoom + (scroller.clientTop || 0)
    return [
      top / rectZoom - viewportTop + readTop(),
      Math.abs(top) < EXACT_PX && height / rectZoom,
      (element as HTMLElement).offsetHeight,
    ] as const
  }

  const hooks = {
    // Negative while the viewport top is above the list, so the measurer can
    // tell scrolls there apart.
    getScrollOffset: () => (scrollOverride ?? getTop()) - containerOffset,
    setScrollOffset(px: number) {
      if (pinnedToEnd) schedulePostRenderScroll(Infinity, true)
      else {
        // The DOM's end, not the list's: the reader can be in content after it.
        const nextTop = Math.max(0, Math.min(maxScroll(true), px + containerOffset))
        // It counts from a scroll that still waits, and replaces that.
        pendingScrollTop = scrollOverride = null
        scrollTo(nextTop)
        settleScroll(nextTop, true)
      }
    },
    getMaxScrollOffset: () => maxTop() - containerOffset,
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
  const measurer = layout.bindMeasurer?.(events, hooks)

  function handleScroll(): void {
    redo(scrollTo)
    scrollOverride = null
    const currentTop = getTop()
    direction = Math.sign(currentTop - lastScrollTop) || direction
    updatePinEnd(currentTop)
    lastScrollTop = currentTop
    measurer?.onScroll()
    syncRange(true, false, true)
  }

  function handleScrollEnd(): void {
    if (!ended()) return
    updatePinEnd(getTop())
    measurer?.onScrollEnd()
    lastScrollTop = getTop()
    // Nothing reports a new `zoom`. A transform can have hidden it, too.
    if (rectZoom !== zoomOf(box)[1]) handleResize()
    // What the ResizeObserver still has to report isn't painted either.
    syncSpacing(sizeOf(box) === boxSize ? start : undefined)
    if (refreshOffset()) syncRange(true)
  }

  let resizeObserver: ResizeObserver | undefined

  function destroy(): void {
    destroyed = true
    listen(false)
    resizeObserver?.disconnect()
    measurer?.destroy()
    signal?.removeEventListener("abort", destroy)
  }

  measureGeometry()
  measureOffset()
  syncRange(false)

  function listen(add: boolean): void {
    const method = add ? "addEventListener" : "removeEventListener"
    events[method]("scroll", handleScroll)
    events[method]("scrollend", handleScrollEnd)
    events[method]("resize", handleResize)
  }

  function handleResize(entries?: ResizeObserverEntry[] | Event): void {
    if (destroyed) return
    boxSize = sizeOf(box)
    // New rows resize the list while the reader scrolls, and with it the page.
    // Only a ResizeObserver passes entries; a window `resize` passes its event.
    let sameViewport =
      scroller !== box &&
      (entries as ResizeObserverEntry[] | undefined)?.every?.((e) => isRoot || e.target === box)
    if (
      sameViewport &&
      !isRoot &&
      // A list that shows again goes back to its end.
      !pinnedToEnd &&
      scroller.scrollHeight > scroller.clientHeight
    ) {
      return syncSpacing()
    }
    // An unsized `overflow: auto` ancestor stops counting as the scroller
    // once it grows with its rows (#341).
    const next = resolveScroller(container, target)
    if (next !== scroller) {
      listen(false)
      bind(next)
      listen(true)
      resizeObserver?.observe(next)
      measureOffset()
      sameViewport = false
    }
    measureGeometry(sameViewport)
    syncSpacing()
    measureOffset()
    // The reader may have scrolled up just now.
    if (getTop() !== lastScrollTop) updatePinEnd(getTop())
    if (pinnedToEnd) schedulePostRenderScroll(Infinity, true)
    syncRange(true, true)
  }

  if (!destroyed) {
    listen(true)
    if (globalThis.ResizeObserver) {
      resizeObserver = new ResizeObserver(handleResize)
      resizeObserver.observe(scroller)
      // The list's own size decides whether an ancestor counts as unsized.
      resizeObserver.observe(box)
    }
    signal?.addEventListener("abort", destroy, { once: true })
  }

  function anchorRange(): readonly [number, number] | undefined {
    const top = (scrollOverride ?? getTop()) - containerOffset
    // Above the list, the reader sees where it starts, so its rows move down.
    // Chats load older messages there and hold the first message instead.
    if (
      viewportSize &&
      !isRunning() &&
      (isEnd ? !pinnedToEnd && top > -viewportSize : top >= 1) &&
      // Nobody reads a hidden list.
      !isHidden()
    )
      // From the first row with a pixel below a sticky header.
      return layout.range(top + padStart + 1, top + viewportSize)
  }

  function setLength(count: number, shift = 0, at?: number): void {
    const held = shift && anchorRange()
    const delta = layout.setLength(count, shift, at)
    if (layout.total() !== checkedTotal) {
      checkedTotal = layout.total()
      // Rows can spill out of a list with its own height and make an ancestor
      // scroll without resizing any element, so no ResizeObserver fires (#521).
      // Runs once they rendered, before a scroll scheduled below.
      queueMicrotask(() => {
        if (destroyed) return
        if (target === "parent" && container.scrollHeight > container.clientHeight) handleResize()
        // A scroll that waits goes to a row that isn't painted yet.
        syncSpacing(scrollOverride === null ? start : undefined, true)
      })
    }
    if (held) schedulePostRenderScroll((scrollOverride ?? getTop()) + delta)
    else if (pinnedToEnd && count) schedulePostRenderScroll(Infinity)
    syncRange(false, true)
  }

  function scrollToIndex(index: number, scrollOptions?: NaosVirtualScrollToOptions): void {
    const count = layout.length()
    if (count === 0) return
    const clamped = Math.max(0, Math.min(count - 1, Math.floor(index)))
    const align = scrollOptions?.align ?? "nearest"
    // Content above the list can change without a scroll or resize event.
    measureGeometry()
    refreshOffset()
    syncSpacing(start, true)
    const nextTop = targetOffsetForIndex(clamped, align)
    if (nextTop !== null) {
      // The jump replaces a scroll still waiting for the render, such as the
      // one that keeps a chat at its end.
      pendingScrollTop = scrollOverride = null
      let behavior = scrollOptions?.behavior ?? "auto"
      // "auto" would still animate under CSS `scroll-behavior: smooth`.
      if (behavior === "smooth" && globalThis.matchMedia?.(REDUCED_MOTION_QUERY).matches) {
        behavior = "instant"
      }
      const smooth = scrollTo(nextTop, behavior)
      if (behavior !== "smooth") settleScroll(nextTop, false, behavior)
      updatePinEnd(nextTop, clamped)
      measurer?.onScrollTo(clamped, align, smooth)
    }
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
    get scroller() {
      return scroller
    },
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
