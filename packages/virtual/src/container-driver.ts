import { resolveScroller } from "./dom.js"
import { computeVirtualSegments } from "./segments.js"
import type {
  NaosVirtualDriver,
  NaosVirtualDriverOptions,
  NaosVirtualScrollToOptions,
  NaosVirtualSegment,
} from "./types.js"

const DEFAULT_OVERSCAN = 5
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"

function prefersReducedMotion(): boolean {
  if (typeof globalThis.matchMedia !== "function") return false
  try {
    return globalThis.matchMedia(REDUCED_MOTION_QUERY).matches
  } catch {
    return false
  }
}

/**
 * Binds a headless layout to a scrolling container element.
 *
 * - Reacts directly in the browser's frame-coalesced `scroll` step so range
 *   updates paint in the same frame instead of deferring an extra 16.7 ms.
 * - Applies direction-aware overscan (~1/3 viewport ahead of travel, fixed buffer behind).
 * - Disables native `overflow-anchor` on the resolved scroller.
 * - Falls back gracefully in zero-layout environments (jsdom/happy-dom) and
 *   honors `data-naos-virtual="off"` as a test escape hatch.
 * - Releases all listeners and observers when `options.signal` aborts or `destroy()` runs.
 */
export function containerDriver(
  container: HTMLElement,
  options: NaosVirtualDriverOptions,
): NaosVirtualDriver {
  const { layout, onRange, signal } = options
  const baseOverscan =
    options.overscan !== undefined && Number.isFinite(options.overscan) && options.overscan >= 0
      ? Math.floor(options.overscan)
      : DEFAULT_OVERSCAN

  const scroller = resolveScroller(container, options.scroller ?? "parent")
  if (scroller.style) {
    scroller.style.overflowAnchor = "none"
  }

  let start = 0
  let end = 0
  let viewportSize = 0
  let containerOffset = 0
  let lastScrollTop = scroller.scrollTop || 0
  let direction = 0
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
        // Without a clipping/scrolling overflow, clientHeight expands with the
        // rendered rows and would feed back into ResizeObserver.
        viewportSize = 0
        containerOffset = 0
        return
      }
    }
    viewportSize = rawHeight
    if (scroller === container || viewportSize === 0) {
      containerOffset = 0
      return
    }
    const containerRect = container.getBoundingClientRect()
    const scrollerRect = scroller.getBoundingClientRect()
    containerOffset = containerRect.top - scrollerRect.top + (scroller.scrollTop || 0)
  }

  function computeRange(): readonly [number, number] {
    const count = layout.length()
    if (count === 0) return [0, 0]
    if (isVirtualDisabled()) return [0, count]
    if (viewportSize <= 0) {
      return [0, Math.min(count, Math.max(1, baseOverscan * 2))]
    }

    const scrollTop = Math.max(0, (scroller.scrollTop || 0) - containerOffset)
    const [visStart, visEnd] = layout.range(scrollTop, scrollTop + viewportSize)

    const sampleSize = layout.size(visStart < count ? visStart : count - 1) || 1
    const aheadCount = Math.max(baseOverscan, Math.ceil(viewportSize / 3 / sampleSize))
    const before = direction < 0 ? aheadCount : baseOverscan
    const after = direction < 0 ? baseOverscan : aheadCount

    const nextStart = Math.max(0, visStart - before)
    const nextEnd = Math.min(count, visEnd + after)
    return [nextStart, nextEnd]
  }

  function syncRange(notify: boolean): void {
    const [nextStart, nextEnd] = computeRange()
    if (nextStart === start && nextEnd === end) return
    start = nextStart
    end = nextEnd
    if (notify && !destroyed) onRange()
  }

  function handleScroll(): void {
    if (destroyed) return
    const currentTop = scroller.scrollTop || 0
    if (currentTop !== lastScrollTop) {
      direction = currentTop > lastScrollTop ? 1 : -1
      lastScrollTop = currentTop
    }
    syncRange(true)
  }

  let resizeObserver: ResizeObserver | undefined

  function destroy(): void {
    if (destroyed) return
    destroyed = true
    scroller.removeEventListener("scroll", handleScroll)
    resizeObserver?.disconnect()
    resizeObserver = undefined
    signal?.removeEventListener("abort", destroy)
  }

  measureGeometry()
  syncRange(false)

  if (!destroyed) {
    scroller.addEventListener("scroll", handleScroll, { passive: true })
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(() => {
        if (destroyed) return
        measureGeometry()
        syncRange(true)
      })
      resizeObserver.observe(scroller)
    }
    signal?.addEventListener("abort", destroy, { once: true })
  }

  function setLength(count: number, shift?: boolean): void {
    layout.setLength(count, shift)
    syncRange(false)
  }

  function segments(persistedIndices?: readonly number[]): NaosVirtualSegment[] {
    return computeVirtualSegments(layout, start, end, persistedIndices)
  }

  function scrollToIndex(index: number, scrollOptions?: NaosVirtualScrollToOptions): void {
    const count = layout.length()
    if (count === 0) return
    const clamped = Math.max(0, Math.min(count - 1, Math.floor(index)))
    const itemStart = layout.offset(clamped) + containerOffset
    const itemSize = layout.size(clamped)
    const itemEnd = itemStart + itemSize
    const currentTop = scroller.scrollTop || 0
    const align = scrollOptions?.align ?? "nearest"

    let target: number
    if (align === "start") {
      target = itemStart
    } else if (align === "end") {
      target = itemEnd - viewportSize
    } else if (align === "center") {
      target = itemStart - (viewportSize - itemSize) / 2
    } else if (itemStart < currentTop) {
      target = itemStart
    } else if (itemEnd > currentTop + viewportSize) {
      target = itemEnd - viewportSize
    } else {
      return
    }

    const maxScroll = Math.max(0, layout.total() + containerOffset - viewportSize)
    const nextTop = Math.max(0, Math.min(maxScroll, target))
    const requestedBehavior = scrollOptions?.behavior ?? "auto"
    const behavior: ScrollBehavior =
      requestedBehavior === "smooth" && prefersReducedMotion() ? "auto" : requestedBehavior

    if (typeof scroller.scrollTo === "function") {
      scroller.scrollTo({ top: nextTop, behavior })
    } else {
      scroller.scrollTop = nextTop
    }

    if (behavior !== "smooth") {
      lastScrollTop = scroller.scrollTop || nextTop
      syncRange(true)
    }
  }

  function measure(): void {
    if (destroyed) return
    measureGeometry()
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
    scroller,
    setLength,
    segments,
    scrollToIndex,
    measure,
    destroy,
  }
}
