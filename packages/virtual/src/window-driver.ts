import { scrollState } from "./scroll-state.js"
import { computeVirtualSegments } from "./segments.js"
import type {
  NaosVirtualDriver,
  NaosVirtualRowMeasurer,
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

  const [getY, scrolled, isRunning, ended] = scrollState(() => win?.scrollY || 0)

  let start = 0
  let end = 0
  let lastTotal = layout.total()
  let lastLeading = 0
  let viewportSize = 0
  let containerOffset = 0
  let lastScrollY = getY()
  let direction = 0
  let pinnedToEnd = anchor === "end"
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

  function measureOffset(): void {
    containerOffset =
      viewportSize === 0 ? 0 : container.getBoundingClientRect().top + (win.scrollY || 0)
  }

  function measureGeometry(): void {
    viewportSize = win?.innerHeight || 0
    measureOffset()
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

  function maxScroll(): number {
    return Math.max(0, layout.total() + containerOffset - viewportSize)
  }

  /** Whether the list stays at its end: with `top` as the position, or as where a jump goes. */
  function updatePinEnd(top: number, isJump = false): void {
    const running = isRunning()
    if (anchor !== "end" || viewportSize <= 0 || (running && !isJump)) return
    // Rows can have moved the end while a smooth jump was on its way there.
    const arrived = !isJump && Math.abs(top - endJump) < 1
    const delta = top - maxScroll()
    const atEnd = delta >= -PIN_END_THRESHOLD_PX
    pinnedToEnd = arrived || (atEnd && !running)
    endJump = atEnd && running ? top : NaN
    if (arrived && Math.abs(delta) > PIN_END_THRESHOLD_PX) schedulePostRenderScroll(maxScroll())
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
    if (typeof win?.scrollTo === "function") win.scrollTo({ top: next, behavior })
    return scrolled(next, behavior, docEl)
  }

  function schedulePostRenderScroll(targetY: number): void {
    const next = Math.max(0, targetY)
    const hadPending = pendingScrollY !== null
    pendingScrollY = scrollOverride = next
    if (hadPending) return
    queueMicrotask(() => {
      let target = pendingScrollY
      pendingScrollY = scrollOverride = null
      // A jump can have replaced it. A hidden list must not scroll the page.
      if (destroyed || target === null || container.checkVisibility?.() === false) return
      // Content above the list can change in the same render.
      target -= containerOffset
      measureOffset()
      target += containerOffset
      scrollWindowTo(target)
      lastScrollY = getY() || target
      measurer?.onScroll(true)
    })
  }

  function targetOffsetForIndex(index: number, align: NaosVirtualScrollAlign): number | null {
    const itemStart = layout.offset(index) + containerOffset
    const itemSize = layout.size(index)
    const itemEnd = itemStart + itemSize
    const currentY = scrollOverride ?? getY()

    let target: number
    if (align === "start") target = itemStart
    else if (align === "end") target = itemEnd - viewportSize
    else if (align === "center") target = itemStart - (viewportSize - itemSize) / 2
    else if (itemStart < currentY) target = itemStart
    else if (itemEnd > currentY + viewportSize) target = itemEnd - viewportSize
    else return null

    // Clamp to the document so a finished smooth scroll matches the recorded target.
    // The scroll limit uses the scrolling element's clientHeight: innerHeight
    // includes a horizontal scrollbar, which would stop short of the document
    // end, and in quirks mode <body> (not <html>) carries the viewport size.
    // A null scrollingElement (quirks mode with a scrollable <body>) leaves the
    // limit unknown, so the target stays unclamped; undefined means no support.
    const doc = container.ownerDocument
    const scrollEl = doc?.scrollingElement === undefined ? docEl : doc.scrollingElement
    const maxY = (scrollEl?.scrollHeight ?? Infinity) - (scrollEl?.clientHeight || viewportSize)
    return Math.max(0, Math.min(maxY, target))
  }

  const measurer: NaosVirtualRowMeasurer | undefined =
    win &&
    layout.bindMeasurer?.(win, {
      getScrollOffset: () => getY() - containerOffset,
      setScrollOffset(px) {
        const nextY = Math.max(0, px + containerOffset)
        scrollWindowTo(nextY)
        lastScrollY = getY() || nextY
      },
      getMaxScrollOffset: () =>
        (container.ownerDocument.scrollingElement ?? docEl!).scrollHeight -
        viewportSize -
        containerOffset,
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
    if (destroyed) return
    scrollOverride = null
    const currentY = getY()
    if (currentY !== lastScrollY) {
      direction = currentY > lastScrollY ? 1 : -1
      lastScrollY = currentY
    }
    updatePinEnd(currentY)
    measurer?.onScroll()
    syncRange(true, false, true)
  }

  function handleScrollEnd(): void {
    ended()
    updatePinEnd(getY())
    if (!destroyed && refreshOffset()) syncRange(true)
  }

  function handleResize(): void {
    if (destroyed) return
    measureGeometry()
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
    measurer?.destroy()
    signal?.removeEventListener("abort", destroy)
  }

  measureGeometry()
  syncRange(false)

  if (!destroyed && win) {
    win.addEventListener("scroll", handleScroll, { passive: true })
    win.addEventListener("scrollend", handleScrollEnd, { passive: true })
    win.addEventListener("resize", handleResize, { passive: true })
    signal?.addEventListener("abort", destroy, { once: true })
  }

  function anchorRange(): readonly [number, number] | undefined {
    const top = (scrollOverride ?? getY()) - containerOffset
    if (
      viewportSize > 0 &&
      !isRunning() &&
      (anchor === "end" ? !pinnedToEnd && top > -viewportSize : top >= 1) &&
      // Nobody reads a hidden list.
      container.checkVisibility?.() !== false
    ) {
      return layout.range(top, top + viewportSize)
    }
    return undefined
  }

  function setLength(count: number, shift = 0, at?: number): void {
    const held = shift !== 0 && anchorRange()
    const delta = layout.setLength(count, shift, at)
    if (held) {
      schedulePostRenderScroll((scrollOverride ?? getY()) + delta)
    } else if (pinnedToEnd && count > 0 && viewportSize > 0) {
      schedulePostRenderScroll(maxScroll())
    }
    syncRange(false, Boolean(measurer))
  }

  function scrollToIndex(index: number, scrollOptions?: NaosVirtualScrollToOptions): void {
    const count = layout.length()
    if (count === 0) return
    const clamped = Math.max(0, Math.min(count - 1, Math.floor(index)))
    const align: NaosVirtualScrollAlign = scrollOptions?.align ?? "nearest"
    refreshOffset()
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
    if (!smooth) lastScrollY = getY() || target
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
      computeVirtualSegments(layout, start, end, persistedIndices),
    observeRow: (element: Element, index: number) => measurer?.observe(element, index),
    unobserveRow: (element: Element) => measurer?.unobserve(element),
    scrollToIndex,
    measure() {
      if (destroyed) return
      measureGeometry()
      syncRange(true, Boolean(measurer))
    },
    destroy,
  }
}
