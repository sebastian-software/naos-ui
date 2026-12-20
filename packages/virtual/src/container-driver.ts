import { resolveScroller } from "./dom.js"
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
 * - Supports prepend anchoring (`setLength(n, true)`) and `anchor: "end"` for chat/streaming.
 */
export function containerDriver(
  container: HTMLElement,
  options: NaosVirtualDriverOptions,
): NaosVirtualDriver<HTMLElement> {
  const { layout, onRange, signal } = options
  const anchor = options.anchor ?? "start"
  const baseOverscan =
    options.overscan !== undefined && Number.isFinite(options.overscan) && options.overscan >= 0
      ? Math.floor(options.overscan)
      : DEFAULT_OVERSCAN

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
  bind(resolveScroller(container, options.scroller ?? "parent"))

  let start = 0
  let end = 0
  let lastTotal = layout.total()
  let lastLeading = 0
  let viewportSize = 0
  let containerOffset = 0
  let lastScrollTop = scroller.scrollTop || 0
  let direction = 0
  let pinnedToEnd = anchor === "end"
  let pendingScrollTop: number | null = null
  let scrollOverride: number | null = null
  let destroyed = Boolean(signal?.aborted)

  function isVirtualDisabled(): boolean {
    return (
      scroller.getAttribute?.("data-naos-virtual") === "off" ||
      container.getAttribute?.("data-naos-virtual") === "off"
    )
  }

  function measureGeometry(): void {
    const rawHeight = scroller.clientHeight || 0
    if (scroller === container && rawHeight > 0 && typeof getComputedStyle === "function") {
      const overflowY = getComputedStyle(scroller).overflowY
      if (overflowY === "visible" || overflowY === "clip") {
        viewportSize = 0
        containerOffset = 0
        return
      }
    }
    viewportSize = rawHeight
    measureOffset()
  }

  /** Where the list starts in the scroller. Content above it can change without a resize. */
  function measureOffset(): void {
    containerOffset =
      scroller === container || viewportSize === 0
        ? 0
        : container.getBoundingClientRect().top -
          (isRoot ? 0 : scroller.getBoundingClientRect().top) +
          (scroller.scrollTop || 0)
  }

  function computeRange(): readonly [number, number] {
    const count = layout.length()
    if (count === 0) return [0, 0]
    if (isVirtualDisabled()) return [0, count]
    if (viewportSize <= 0) {
      const limit = Math.min(count, Math.max(1, baseOverscan * 2))
      return anchor === "end" ? [count - limit, count] : [0, limit]
    }

    const scrollTop = Math.max(0, (scrollOverride ?? scroller.scrollTop ?? 0) - containerOffset)
    const [visStart, visEnd] = layout.range(scrollTop, scrollTop + viewportSize)

    const sampleSize = layout.size(visStart < count ? visStart : count - 1) || 1
    const aheadCount = Math.max(baseOverscan, Math.ceil(viewportSize / 3 / sampleSize))
    const before = direction < 0 ? aheadCount : baseOverscan
    const after = direction < 0 ? baseOverscan : aheadCount

    return [Math.max(0, visStart - before), Math.min(count, visEnd + after)]
  }

  function syncRange(notify: boolean, checkMetrics = false): void {
    const [nextStart, nextEnd] = computeRange()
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

  function maxScroll(includeDom = false): number {
    const layoutMax = layout.total() + containerOffset - viewportSize
    return includeDom
      ? Math.max(0, layoutMax, (scroller.scrollHeight || 0) - viewportSize)
      : Math.max(0, layoutMax)
  }

  /** Within the pin threshold of the list end (on the document, from either side). */
  function isAtEnd(top: number): boolean {
    const end = maxScroll(!isRoot)
    return top >= end - PIN_END_THRESHOLD_PX && (!isRoot || top <= end + PIN_END_THRESHOLD_PX)
  }

  function applyPendingScroll(): void {
    const target = pendingScrollTop
    pendingScrollTop = null
    scrollOverride = null
    if (destroyed || target === null) return
    const clamped =
      target === Infinity ? maxScroll(!isRoot) : Math.max(0, Math.min(maxScroll(true), target))
    scroller.scrollTop = clamped
    lastScrollTop = scroller.scrollTop || clamped
  }

  function schedulePostRenderScroll(targetTop: number, afterFlush = false): void {
    const next = targetTop === Infinity ? Infinity : Math.max(0, targetTop)
    const hadPending = pendingScrollTop !== null
    pendingScrollTop = next
    if (hadPending) return
    const run = afterFlush ? () => queueMicrotask(applyPendingScroll) : applyPendingScroll
    queueMicrotask(run)
  }

  function targetOffsetForIndex(index: number, align: NaosVirtualScrollAlign): number | null {
    const itemStart = layout.offset(index) + containerOffset
    const itemSize = layout.size(index)
    const itemEnd = itemStart + itemSize
    const currentTop = scroller.scrollTop || 0

    let target: number
    if (align === "start") target = itemStart
    else if (align === "end") target = itemEnd - viewportSize
    else if (align === "center") target = itemStart - (viewportSize - itemSize) / 2
    else if (itemStart < currentTop) target = itemStart
    else if (itemEnd > currentTop + viewportSize) target = itemEnd - viewportSize
    else return null

    return Math.max(0, Math.min(maxScroll(isRoot), target))
  }

  const measurer: NaosVirtualRowMeasurer | undefined = layout.bindMeasurer?.(events, {
    // Negative while the viewport top is above the list, so the measurer can
    // tell scrolls there apart.
    getScrollOffset: () => (scroller.scrollTop || 0) - containerOffset,
    setScrollOffset(px) {
      if (anchor === "end" && pinnedToEnd) {
        scrollOverride = maxScroll()
        schedulePostRenderScroll(Infinity, true)
        return
      }
      const nextTop = Math.max(0, Math.min(maxScroll(isRoot), px + containerOffset))
      scroller.scrollTop = nextTop
      if (Math.abs((scroller.scrollTop || 0) - nextTop) > 1) {
        scrollOverride = nextTop
        schedulePostRenderScroll(nextTop, true)
      } else {
        lastScrollTop = scroller.scrollTop || nextTop
      }
    },
    getViewportSize: () => viewportSize,
    isAnchorEnd: () => anchor === "end",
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
    if (destroyed) return
    scrollOverride = null
    measureOffset()
    const currentTop = scroller.scrollTop || 0
    if (currentTop !== lastScrollTop) {
      direction = currentTop > lastScrollTop ? 1 : -1
      lastScrollTop = currentTop
    }
    if (anchor === "end" && viewportSize > 0 && pendingScrollTop !== Infinity) {
      pinnedToEnd = isAtEnd(currentTop)
    }
    measurer?.onScroll()
    syncRange(true)
  }

  let resizeObserver: ResizeObserver | undefined

  function destroy(): void {
    if (destroyed) return
    destroyed = true
    pendingScrollTop = null
    scrollOverride = null
    listen(false)
    resizeObserver?.disconnect()
    resizeObserver = undefined
    measurer?.destroy()
    signal?.removeEventListener("abort", destroy)
  }

  measureGeometry()
  syncRange(false)

  function listen(add: boolean): void {
    const method = add ? "addEventListener" : "removeEventListener"
    events[method]("scroll", handleScroll, { passive: true })
    events[method]("resize", handleResize, { passive: true })
  }

  function handleResize(): void {
    if (destroyed) return
    // An `overflow: auto` ancestor without a height grows with its rows and
    // never scrolls, so every row would render. Once it holds more than two
    // viewports without overflowing, follow the next scroller up (#341). A
    // measurer keeps its `scrollend` listener on the old one; its fallback
    // timer ends deferred corrections instead.
    const height = scroller.clientHeight
    if (!isRoot && height >= scroller.scrollHeight && height > 2 * globalThis.innerHeight) {
      listen(false)
      bind(resolveScroller(scroller))
      listen(true)
      resizeObserver?.observe(scroller)
    }
    measureGeometry()
    syncRange(true, Boolean(measurer))
  }

  if (!destroyed) {
    listen(true)
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(handleResize)
      resizeObserver.observe(scroller)
    }
    signal?.addEventListener("abort", destroy, { once: true })
  }

  function setLength(count: number, shift = false): void {
    const shiftDelta = layout.setLength(count, shift)
    // Prepends push the reader's content down only once the list starts at or
    // above the viewport top.
    if (shift && shiftDelta !== 0 && viewportSize > 0 && scroller.scrollTop >= containerOffset) {
      const nextTop = Math.max(0, (scroller.scrollTop || 0) + shiftDelta)
      scrollOverride = nextTop
      schedulePostRenderScroll(nextTop)
    } else if (anchor === "end" && pinnedToEnd && count > 0 && viewportSize > 0) {
      scrollOverride = maxScroll()
      schedulePostRenderScroll(Infinity)
    }
    syncRange(false, Boolean(measurer))
  }

  function scrollToIndex(index: number, scrollOptions?: NaosVirtualScrollToOptions): void {
    const count = layout.length()
    if (count === 0) return
    const clamped = Math.max(0, Math.min(count - 1, Math.floor(index)))
    const align = scrollOptions?.align ?? "nearest"
    const nextTop = targetOffsetForIndex(clamped, align)
    if (nextTop === null) return

    const requested = scrollOptions?.behavior ?? "auto"
    const behavior: ScrollBehavior =
      requested === "smooth" && globalThis.matchMedia?.(REDUCED_MOTION_QUERY).matches
        ? "auto"
        : requested

    // Without `Element.scrollTo` (jsdom), jump.
    if (scroller.scrollTo) scroller.scrollTo({ top: nextTop, behavior })
    else scroller.scrollTop = nextTop
    measurer?.onScrollTo(clamped, align, behavior === "smooth")

    if (behavior !== "smooth") {
      lastScrollTop = scroller.scrollTop || nextTop
      if (anchor === "end" && viewportSize > 0) {
        pinnedToEnd = isAtEnd(lastScrollTop)
      }
      syncRange(true)
    }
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
    segments: (persistedIndices?: readonly number[]): NaosVirtualSegment[] =>
      computeVirtualSegments(layout, start, end, persistedIndices),
    observeRow: (element: Element, index: number) => measurer?.observe(element, index),
    unobserveRow: (element: Element) => measurer?.unobserve(element),
    scrollToIndex,
    measure: handleResize,
    destroy,
  }
}
