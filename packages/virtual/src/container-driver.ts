import { isVirtualOff, resolveScroller } from "./dom.js"
import { scrollState } from "./scroll-state.js"
import { computeVirtualSegments } from "./segments.js"
import type {
  NaosVirtualDriver,
  NaosVirtualDriverOptions,
  NaosVirtualRowMeasurer,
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
  const [getTop, scrolled, isRunning, ended] = scrollState(() => scroller.scrollTop || 0)

  let start = 0
  let end = 0
  let lastTotal = layout.total()
  let lastLeading = 0
  let checkedTotal = 0
  let viewportSize = 0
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

  function measureGeometry(): void {
    // A `"self"` list that doesn't scroll has no viewport of its own.
    viewportSize =
      scroller === container &&
      globalThis.getComputedStyle &&
      /visible|clip/.test(getComputedStyle(scroller).overflowY)
        ? 0
        : scroller.clientHeight || 0
    measureOffset()
  }

  /** Where the list starts in the scroller. Content above it can change without a resize. */
  function measureOffset(): void {
    containerOffset =
      scroller === container || !viewportSize
        ? 0
        : container.getBoundingClientRect().top -
          (isRoot ? 0 : scroller.getBoundingClientRect().top) +
          (scroller.scrollTop || 0)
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

  /** Whether the list stays at its end: with `top` as the position, or as where a jump goes. */
  function updatePinEnd(top: number, isJump = false): void {
    const running = isRunning()
    if (!isEnd || !viewportSize || pendingScrollTop === Infinity || (running && !isJump)) return
    // Rows can have moved the end while a smooth jump was on its way there.
    const arrived = !isJump && Math.abs(top - endJump) < 1
    const delta = top - maxScroll(!isRoot)
    const atEnd = (isRoot ? Math.abs(delta) : -delta) <= PIN_END_THRESHOLD_PX
    pinnedToEnd = arrived || (atEnd && !running)
    endJump = atEnd && running ? top : NaN
    if (arrived && !atEnd) schedulePostRenderScroll(Infinity)
  }

  function refreshOffset(): boolean {
    const prev = containerOffset
    measureOffset()
    if (containerOffset === prev) return false
    updatePinEnd(getTop())
    return true
  }

  function maxScroll(includeDom = false): number {
    return Math.max(
      0,
      Math.max(layout.total() + containerOffset, includeDom ? scroller.scrollHeight || 0 : 0) -
        viewportSize,
    )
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
    if (scroller.scrollTo) scroller.scrollTo({ top, behavior })
    else scroller.scrollTop = top
    return scrolled(top, behavior, scroller)
  }

  function applyPendingScroll(): void {
    let target = pendingScrollTop
    pendingScrollTop = scrollOverride = null
    // A jump can have replaced it. A hidden list must not scroll what's around it.
    if (destroyed || target === null || container.checkVisibility?.() === false) return
    // Content above the list can change in the same render: a "loading" row
    // that goes away, or another list on the same scroller.
    target -= containerOffset
    measureOffset()
    target += containerOffset
    const top = Math.min(maxScroll(!isRoot || target < Infinity), target)
    scrollTo(top, pendingBehavior)
    lastScrollTop = getTop()
    measurer?.onScroll(true)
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
    const itemStart = layout.offset(index) + containerOffset
    const itemSize = layout.size(index)
    const itemEnd = itemStart + itemSize
    const currentTop = scrollOverride ?? getTop()

    let target: number
    if (align === "start" || (align === "nearest" && itemStart < currentTop)) target = itemStart
    else if (align === "end" || (align === "nearest" && itemEnd > currentTop + viewportSize))
      target = itemEnd - viewportSize
    else if (align === "center") target = itemStart - (viewportSize - itemSize) / 2
    else return null

    return Math.max(0, Math.min(maxScroll(isRoot), target))
  }

  const measurer: NaosVirtualRowMeasurer | undefined = layout.bindMeasurer?.(events, {
    // Negative while the viewport top is above the list, so the measurer can
    // tell scrolls there apart.
    getScrollOffset: () => (scrollOverride ?? getTop()) - containerOffset,
    setScrollOffset(px) {
      if (pinnedToEnd) schedulePostRenderScroll(Infinity, true)
      else {
        // The DOM's end, not the list's: the reader can be in content after it.
        const nextTop = Math.max(0, Math.min(maxScroll(true), px + containerOffset))
        scrollTo(nextTop)
        settleScroll(nextTop, true)
      }
    },
    getMaxScrollOffset: () => scroller.scrollHeight - viewportSize - containerOffset,
    getViewportSize: () => viewportSize,
    isPinnedToEnd: () => pinnedToEnd,
    targetOffsetForIndex(index, align) {
      const top = targetOffsetForIndex(index, align)
      return top === null ? null : top - containerOffset
    },
    // Moves outside the window can change spacers without moving the window.
    onLayoutChanged: () => {
      lastLeading = NaN
      syncRange(true, true)
    },
  })

  function handleScroll(): void {
    scrollOverride = null
    const currentTop = getTop()
    direction = Math.sign(currentTop - lastScrollTop) || direction
    updatePinEnd((lastScrollTop = currentTop))
    measurer?.onScroll()
    syncRange(true, false, true)
  }

  function handleScrollEnd(): void {
    ended()
    updatePinEnd(getTop())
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
  syncRange(false)

  function listen(add: boolean): void {
    const method = add ? "addEventListener" : "removeEventListener"
    const passive = { passive: true }
    events[method]("scroll", handleScroll, passive)
    events[method]("scrollend", handleScrollEnd, passive)
    events[method]("resize", handleResize, passive)
  }

  function handleResize(entries?: ResizeObserverEntry[] | Event): void {
    if (destroyed) return
    if (
      !isRoot &&
      scroller !== container &&
      // Only a ResizeObserver passes entries; a window `resize` passes its event.
      (entries as ResizeObserverEntry[] | undefined)?.every?.((e) => e.target === container) &&
      scroller.scrollHeight > scroller.clientHeight
    ) {
      return
    }
    // An unsized `overflow: auto` ancestor stops counting as the scroller
    // once it grows with its rows (#341). A measurer keeps its `scrollend`
    // listener on the first scroller; its fallback timer ends deferred
    // corrections instead.
    const next = resolveScroller(container, target)
    if (next !== scroller) {
      listen(false)
      bind(next)
      listen(true)
      resizeObserver?.observe(next)
    }
    measureGeometry()
    syncRange(true, true)
  }

  if (!destroyed) {
    listen(true)
    if (globalThis.ResizeObserver) {
      resizeObserver = new ResizeObserver(handleResize)
      resizeObserver.observe(scroller)
      // The list's own size decides whether an ancestor counts as unsized.
      resizeObserver.observe(container)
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
      container.checkVisibility?.() !== false
    )
      return layout.range(top, top + viewportSize)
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
        if (target === "parent" && container.scrollHeight > container.clientHeight) handleResize()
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
    refreshOffset()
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
      updatePinEnd(nextTop, true)
      if (behavior !== "smooth") settleScroll(nextTop, false, behavior)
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
      computeVirtualSegments(layout, start, end, persistedIndices),
    observeRow: (element: Element, index: number) => measurer?.observe(element, index),
    unobserveRow: (element: Element) => measurer?.unobserve(element),
    scrollToIndex,
    measure: handleResize,
    destroy,
  }
}
