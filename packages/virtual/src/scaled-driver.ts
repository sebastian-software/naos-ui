import { resolveHorizontalScroller, resolveScroller } from "./dom.js"
import { computeVirtualSegments } from "./segments.js"
import type {
  NaosVirtualDriver,
  NaosVirtualRowMeasurer,
  NaosVirtualScaledDriverOptions,
  NaosVirtualScrollAlign,
  NaosVirtualScrollToOptions,
  NaosVirtualSegment,
} from "./types.js"

const DEFAULT_OVERSCAN = 5
const DEFAULT_MAX_SCROLL_SIZE = 10_000_000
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
 * Tree-shakeable container scroll driver supporting scaled coordinates for
 * very large lists (> 10M px logical size) that would otherwise hit browser
 * element-height ceilings (Firefox ~17.8M px, Chromium/Safari ~33.5M px).
 *
 * When `layout.total() <= maxScrollSize`, coordinates are 1:1 with the DOM.
 * Beyond `maxScrollSize`, DOM scroll space is capped at `maxScrollSize` while
 * mounted rows keep exact 1:1 pixel height and spacer sizes always sum with
 * rendered rows to `domTotal`.
 */
export function scaledContainerDriver(
  container: HTMLElement,
  options: NaosVirtualScaledDriverOptions,
): NaosVirtualDriver<HTMLElement> {
  const { layout, onRange, signal } = options
  const axis = options.axis ?? "vertical"
  const horizontal = axis === "horizontal"
  const anchor = options.anchor ?? "start"
  const baseOverscan =
    options.overscan !== undefined && Number.isFinite(options.overscan) && options.overscan >= 0
      ? Math.floor(options.overscan)
      : DEFAULT_OVERSCAN
  const maxScrollSize =
    options.maxScrollSize !== undefined &&
    Number.isFinite(options.maxScrollSize) &&
    options.maxScrollSize > 0
      ? options.maxScrollSize
      : DEFAULT_MAX_SCROLL_SIZE

  const scroller = horizontal
    ? resolveHorizontalScroller(container, options.scroller ?? "parent")
    : resolveScroller(container, options.scroller ?? "parent")
  if (scroller.style) {
    scroller.style.overflowAnchor = "none"
  }
  // The document's scrolling element scrolls the viewport: its scroll events
  // reach the window, which also reports viewport resizes.
  const doc = scroller.ownerDocument
  const events: EventTarget = (scroller === doc?.scrollingElement && doc.defaultView) || scroller
  // On the document, content after the list scrolls too: corrections clamp to
  // the DOM, while the "end" for `anchor: "end"` is the end of the list.
  const isRoot = events !== scroller

  const getScroll = (): number => (horizontal ? scroller.scrollLeft : scroller.scrollTop) || 0
  const setScroll = (px: number): void => {
    if (horizontal) scroller.scrollLeft = px
    else scroller.scrollTop = px
  }

  let start = 0
  let end = 0
  let lastDomTotal = Math.min(layout.total(), maxScrollSize)
  let lastLeading = 0
  let viewportSize = 0
  let containerOffset = 0
  let lastScroll = getScroll()
  let direction = 0
  let pinnedToEnd = anchor === "end"
  let pendingScroll: number | null = null
  let scrollOverride: number | null = null
  let destroyed = Boolean(signal?.aborted)

  function isVirtualDisabled(): boolean {
    return (
      scroller.getAttribute?.("data-naos-virtual") === "off" ||
      container.getAttribute?.("data-naos-virtual") === "off"
    )
  }

  function isScaled(): boolean {
    return layout.total() > maxScrollSize
  }

  function domTotal(): number {
    return Math.min(layout.total(), maxScrollSize)
  }

  function maxDomScroll(): number {
    return Math.max(0, domTotal() - viewportSize)
  }

  function maxLogicalScroll(): number {
    return Math.max(0, layout.total() - viewportSize)
  }

  function domToLogical(domScrollPos: number): number {
    const clampedDom = Math.max(0, domScrollPos)
    if (!isScaled()) return clampedDom
    const domMax = maxDomScroll()
    const logicalMax = maxLogicalScroll()
    if (domMax <= 0 || logicalMax <= 0) return 0
    return Math.max(0, Math.min(logicalMax, (clampedDom / domMax) * logicalMax))
  }

  function logicalToDom(logicalScrollPos: number): number {
    // Unscaled is 1:1, including offsets above the list or past its end;
    // callers clamp to the scroller's range.
    if (!isScaled()) return logicalScrollPos
    const clampedLogical = Math.max(0, logicalScrollPos)
    const domMax = maxDomScroll()
    const logicalMax = maxLogicalScroll()
    if (logicalMax <= 0 || domMax <= 0) return 0
    return Math.max(0, Math.min(domMax, (clampedLogical / logicalMax) * domMax))
  }

  /** Logical scroll offset; while unscaled, negative when the list starts below the viewport top. */
  function logicalScroll(): number {
    return !isScaled()
      ? (scrollOverride ?? getScroll()) - containerOffset
      : domToLogical(currentDomContentScroll())
  }

  function currentDomContentScroll(): number {
    return Math.max(0, (scrollOverride ?? getScroll()) - containerOffset)
  }

  function measureGeometry(): void {
    const rawSize = (horizontal ? scroller.clientWidth : scroller.clientHeight) || 0
    if (scroller === container && rawSize > 0 && typeof getComputedStyle === "function") {
      const style = getComputedStyle(scroller)
      const overflow = horizontal ? style.overflowX : style.overflowY
      if (overflow === "visible" || overflow === "clip") {
        viewportSize = 0
        containerOffset = 0
        return
      }
    }
    viewportSize = rawSize
    if (scroller === container || viewportSize === 0) {
      containerOffset = 0
      return
    }
    const containerRect = container.getBoundingClientRect()
    const scrollerRect = isRoot ? { left: 0, top: 0 } : scroller.getBoundingClientRect()
    containerOffset =
      (horizontal ? containerRect.left - scrollerRect.left : containerRect.top - scrollerRect.top) +
      getScroll()
  }

  function computeWindowLeading(winStart: number, winEnd: number): number {
    const count = layout.length()
    if (count === 0) return 0
    if (!isScaled()) {
      return winStart < count ? layout.offset(winStart) : layout.total()
    }
    const domScroll = currentDomContentScroll()
    const logicalScroll = domToLogical(domScroll)
    const startOffset = winStart < count ? layout.offset(winStart) : layout.total()
    const endOffset = winEnd < count ? layout.offset(winEnd) : layout.total()
    const renderedSize = Math.max(0, endOffset - startOffset)
    const rawLeading = domScroll - (logicalScroll - startOffset)
    return Math.max(0, Math.min(Math.max(0, domTotal() - renderedSize), rawLeading))
  }

  function computeRange(): readonly [number, number] {
    const count = layout.length()
    if (count === 0) return [0, 0]
    if (isVirtualDisabled()) return [0, count]
    if (viewportSize <= 0) {
      const limit = Math.min(count, Math.max(1, baseOverscan * 2))
      return anchor === "end" ? [count - limit, count] : [0, limit]
    }

    const logicalScroll = domToLogical(currentDomContentScroll())
    const [visStart, visEnd] = layout.range(logicalScroll, logicalScroll + viewportSize)

    const sampleSize = layout.size(visStart < count ? visStart : count - 1) || 1
    const aheadCount = Math.max(baseOverscan, Math.ceil(viewportSize / 3 / sampleSize))
    const before = direction < 0 ? aheadCount : baseOverscan
    const after = direction < 0 ? baseOverscan : aheadCount

    return [Math.max(0, visStart - before), Math.min(count, visEnd + after)]
  }

  function syncRange(notify: boolean, checkMetrics = false): void {
    const [nextStart, nextEnd] = computeRange()
    const nextDomTotal = domTotal()
    const nextLeading = computeWindowLeading(nextStart, nextEnd)
    const shouldCheckMetrics = checkMetrics || isScaled()
    if (
      nextStart === start &&
      nextEnd === end &&
      (!shouldCheckMetrics ||
        (nextDomTotal === lastDomTotal && Math.abs(nextLeading - lastLeading) <= 0.5))
    ) {
      return
    }
    start = nextStart
    end = nextEnd
    lastDomTotal = nextDomTotal
    lastLeading = nextLeading
    if (notify && !destroyed) onRange()
  }

  function maxScroll(includeDom = false): number {
    const layoutMax = domTotal() + containerOffset - viewportSize
    const domScrollSize = (horizontal ? scroller.scrollWidth : scroller.scrollHeight) || 0
    return includeDom
      ? Math.max(0, layoutMax, domScrollSize - viewportSize)
      : Math.max(0, layoutMax)
  }

  /** Within the pin threshold of the list end (on the document, from either side). */
  function isAtEnd(pos: number): boolean {
    const end = maxScroll(!isRoot)
    return pos >= end - PIN_END_THRESHOLD_PX && (!isRoot || pos <= end + PIN_END_THRESHOLD_PX)
  }

  function applyPendingScroll(): void {
    const target = pendingScroll
    pendingScroll = null
    scrollOverride = null
    if (destroyed || target === null) return
    const clamped =
      target === Infinity ? maxScroll(!isRoot) : Math.max(0, Math.min(maxScroll(true), target))
    setScroll(clamped)
    lastScroll = getScroll() || clamped
  }

  function schedulePostRenderScroll(targetPos: number, afterFlush = false): void {
    const next = targetPos === Infinity ? Infinity : Math.max(0, targetPos)
    const hadPending = pendingScroll !== null
    pendingScroll = next
    if (hadPending) return
    const run = afterFlush ? () => queueMicrotask(applyPendingScroll) : applyPendingScroll
    queueMicrotask(run)
  }

  function targetLogicalOffsetForIndex(
    index: number,
    align: NaosVirtualScrollAlign,
  ): number | null {
    const itemStart = layout.offset(index)
    const itemSize = layout.size(index)
    const itemEnd = itemStart + itemSize
    const currentLogical = logicalScroll()

    let target: number
    if (align === "start") target = itemStart
    else if (align === "end") target = itemEnd - viewportSize
    else if (align === "center") target = itemStart - (viewportSize - itemSize) / 2
    else if (itemStart < currentLogical) target = itemStart
    else if (itemEnd > currentLogical + viewportSize) target = itemEnd - viewportSize
    else return null

    // Unscaled, the target may lie above the list or past its end; `targetScroll`
    // clamps it to the scroller.
    return !isScaled() ? target : Math.max(0, Math.min(maxLogicalScroll(), target))
  }

  /** Scroller position for a logical target, clamped to what the scroller can reach. */
  function targetScroll(targetLogical: number): number {
    return Math.max(0, Math.min(maxScroll(isRoot), logicalToDom(targetLogical) + containerOffset))
  }

  const measurer: NaosVirtualRowMeasurer | undefined = layout.bindMeasurer?.(events, {
    getScrollOffset: logicalScroll,
    setScrollOffset(px) {
      if (anchor === "end" && pinnedToEnd) {
        scrollOverride = maxScroll()
        schedulePostRenderScroll(Infinity, true)
        return
      }
      const next = Math.max(0, Math.min(maxScroll(isRoot), logicalToDom(px) + containerOffset))
      setScroll(next)
      if (Math.abs(getScroll() - next) > 1) {
        scrollOverride = next
        schedulePostRenderScroll(next, true)
      } else {
        lastScroll = getScroll() || next
      }
    },
    getViewportSize: () => viewportSize,
    isAnchorEnd: () => anchor === "end",
    isPinnedToEnd: () => pinnedToEnd,
    // The reachable destination, so a finished smooth scroll matches it.
    targetOffsetForIndex(index, align) {
      const target = targetLogicalOffsetForIndex(index, align)
      if (target === null) return null
      const next = targetScroll(target) - containerOffset
      return isScaled() ? domToLogical(next) : next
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
    const current = getScroll()
    if (current !== lastScroll) {
      direction = current > lastScroll ? 1 : -1
      lastScroll = current
    }
    if (anchor === "end" && viewportSize > 0 && pendingScroll !== Infinity) {
      pinnedToEnd = isAtEnd(current)
    }
    measurer?.onScroll()
    syncRange(true)
  }

  let resizeObserver: ResizeObserver | undefined

  function destroy(): void {
    if (destroyed) return
    destroyed = true
    pendingScroll = null
    scrollOverride = null
    events.removeEventListener("scroll", handleScroll)
    events.removeEventListener("resize", handleResize)
    resizeObserver?.disconnect()
    resizeObserver = undefined
    measurer?.destroy()
    signal?.removeEventListener("abort", destroy)
  }

  measureGeometry()
  syncRange(false)

  function handleResize(): void {
    if (destroyed) return
    measureGeometry()
    syncRange(true, Boolean(measurer))
  }

  if (!destroyed) {
    events.addEventListener("scroll", handleScroll, { passive: true })
    events.addEventListener("resize", handleResize, { passive: true })
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(handleResize)
      resizeObserver.observe(scroller)
    }
    signal?.addEventListener("abort", destroy, { once: true })
  }

  function setLength(count: number, shift = false): void {
    const shiftDelta = layout.setLength(count, shift)
    if (shift && shiftDelta !== 0 && viewportSize > 0 && getScroll() >= containerOffset) {
      const nextLogical = Math.max(0, domToLogical(currentDomContentScroll()) + shiftDelta)
      const next = logicalToDom(nextLogical) + containerOffset
      scrollOverride = next
      schedulePostRenderScroll(next)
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
    const targetLogical = targetLogicalOffsetForIndex(clamped, align)
    if (targetLogical === null) return
    const next = targetScroll(targetLogical)

    const requested = scrollOptions?.behavior ?? "auto"
    const behavior: ScrollBehavior =
      requested === "smooth" && prefersReducedMotion() ? "auto" : requested

    if (typeof scroller.scrollTo === "function") {
      scroller.scrollTo(horizontal ? { left: next, behavior } : { top: next, behavior })
    } else {
      setScroll(next)
    }
    measurer?.onScrollTo(clamped, align, behavior === "smooth")

    if (behavior !== "smooth") {
      const applied = getScroll()
      if (Math.abs(applied - next) > 1) {
        scrollOverride = next
        schedulePostRenderScroll(next)
      }
      lastScroll = applied || next
      if (anchor === "end" && viewportSize > 0) {
        pinnedToEnd = isAtEnd(lastScroll)
      }
      syncRange(true, true)
    }
  }

  function segments(persistedIndices?: readonly number[]): NaosVirtualSegment[] {
    if (!isScaled()) {
      return computeVirtualSegments(layout, start, end, persistedIndices)
    }

    const count = layout.length()
    if (count === 0 || end <= start) return []

    const beforePinned: number[] = []
    const afterPinned: number[] = []
    if (persistedIndices && persistedIndices.length > 0) {
      const seen = new Set<number>()
      for (const raw of persistedIndices) {
        if (!Number.isInteger(raw) || raw < 0 || raw >= count || seen.has(raw)) continue
        seen.add(raw)
        if (raw < start) beforePinned.push(raw)
        else if (raw >= end) afterPinned.push(raw)
      }
      beforePinned.sort((a, b) => a - b)
      afterPinned.sort((a, b) => a - b)
    }

    const totalDom = domTotal()
    const startOffset = layout.offset(start)
    const endOffset = end < count ? layout.offset(end) : layout.total()
    const windowSize = Math.max(0, endOffset - startOffset)

    let beforePinnedSize = 0
    for (const idx of beforePinned) beforePinnedSize += layout.size(idx)
    let afterPinnedSize = 0
    for (const idx of afterPinned) afterPinnedSize += layout.size(idx)

    const rawLeading = computeWindowLeading(start, end)
    const leadingSpacer = Math.max(0, rawLeading - beforePinnedSize)
    const used = beforePinnedSize + leadingSpacer + windowSize + afterPinnedSize
    const trailingSpacer = Math.max(0, totalDom - used)

    const result: NaosVirtualSegment[] = []
    for (const idx of beforePinned) {
      result.push({ kind: "items", start: idx, end: idx + 1 })
    }
    if (leadingSpacer > 0) {
      result.push({ kind: "spacer", size: leadingSpacer })
    }
    result.push({ kind: "items", start, end })
    if (trailingSpacer > 0) {
      result.push({ kind: "spacer", size: trailingSpacer })
    }
    for (const idx of afterPinned) {
      result.push({ kind: "items", start: idx, end: idx + 1 })
    }
    return result
  }

  return {
    get start() {
      return start
    },
    get end() {
      return end
    },
    get total() {
      return domTotal()
    },
    scroller,
    setLength,
    segments,
    observeRow: (element: Element, index: number) => measurer?.observe(element, index),
    unobserveRow: (element: Element) => measurer?.unobserve(element),
    scrollToIndex,
    measure() {
      if (destroyed) return
      measureGeometry()
      syncRange(true, true)
    },
    destroy,
  }
}

/**
 * Tree-shakeable horizontal scrolling container driver for inline-axis strips
 * and opt-in grid column virtualization. Reuses the axis-aware driver core
 * without adding any horizontal code to the default vertical `containerDriver`.
 */
export function horizontalContainerDriver(
  container: HTMLElement,
  options: Omit<NaosVirtualScaledDriverOptions, "axis">,
): NaosVirtualDriver<HTMLElement> {
  return scaledContainerDriver(container, {
    ...options,
    axis: "horizontal",
    maxScrollSize: options.maxScrollSize ?? Number.MAX_SAFE_INTEGER,
  })
}
