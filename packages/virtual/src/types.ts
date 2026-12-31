/** Content padding before the first and after the last item, in pixels. */
export type NaosVirtualPadding = readonly [start: number, end: number]

/** Options for `fixedLayout()`. */
export type NaosVirtualFixedOptions = {
  /** Spacing between adjacent items in pixels. Defaults to `0`. */
  gap?: number
  /** Leading and trailing content padding in pixels. Defaults to `[0, 0]`. */
  padding?: NaosVirtualPadding
}

/** Options for `measuredLayout()`. */
export type NaosVirtualMeasuredOptions = NaosVirtualFixedOptions

/** Internal bridge allowing measured layouts to attach row measurement and jump correction without bloating fixed-size bundles. */
export type NaosVirtualMeasureHooks = {
  /** Measure rows along the inline axis (widths) for horizontal drivers. */
  horizontal?: boolean
  getScrollOffset(): number
  /** Scrolls to `px`. `correction` is the jump that `px` adds to `getScrollOffset()`, if any. */
  setScrollOffset(px: number, correction?: number): void
  getViewportSize(): number
  isAnchorEnd(): boolean
  isPinnedToEnd(): boolean
  targetOffsetForIndex(index: number, align: NaosVirtualScrollAlign): number | null
  /**
   * Row sizes changed. `deferredJump` is the part of the correction for rows
   * above the viewport that still waits for a scroll to end.
   */
  onLayoutChanged(deferredJump?: number): void
}

/** Row measurement attached by a measured layout. Drivers call it; apps don't. */
export type NaosVirtualRowMeasurer = {
  observe(element: Element, index: number): void
  unobserve(element: Element): void
  /** Notifies the measurer of a scroll event, or (`true`) a deferred programmatic scroll that just landed. */
  onScroll(programmatic?: boolean): void
  /** Called right after the driver issued the programmatic scroll for `scrollToIndex`. */
  onScrollTo(index: number, align: NaosVirtualScrollAlign, smooth: boolean): void
  destroy(): void
}

/** Item geometry engine shared by the drivers: from `fixedLayout()` or `measuredLayout()`. */
export type NaosVirtualLayout = {
  /** Whether item sizes are measured dynamically instead of fixed. */
  readonly measured: boolean
  /** Current logical item count. */
  length(): number
  /**
   * Updates the logical item count. `shift` is the number of items inserted
   * (positive) or removed (negative) directly above the item that was at index
   * `at`, by default at the start of the list. The rest of the count change
   * happens at the end. Returns how far that item moved in pixels.
   */
  setLength(count: number, shift?: number, at?: number): number
  /** Records a measured block size for `index` and returns the delta in pixels. */
  setSize(index: number, size: number): number
  /** Block size of a single item (excluding gap) in pixels. */
  size(index: number): number
  /** Start offset of `index` in content coordinates. */
  offset(index: number): number
  /** Total content size including padding and inter-item gaps. */
  total(): number
  /** Logical item index at content coordinate `px`. */
  findIndex(px: number): number
  /** Half-open item range `[start, end)` intersecting `[startPx, endPx)`. */
  range(startPx: number, endPx: number): readonly [start: number, end: number]
  /** Switches unmeasured item estimates to the median of measured sizes once enough content is measured. */
  adoptMedian?(viewportPx: number): boolean
  /** Attaches batched row ResizeObserver, jump correction, and iOS/smooth deferral for measured layouts. */
  bindMeasurer?(target: EventTarget, hooks: NaosVirtualMeasureHooks): NaosVirtualRowMeasurer
}

/** One part of the rendered window: a spacer, or a contiguous run of items `[start, end)`. */
export type NaosVirtualSegment =
  | { readonly kind: "spacer"; readonly size: number }
  | { readonly kind: "items"; readonly start: number; readonly end: number }

/** Scroll axis of a driver. */
export type NaosVirtualAxis = "vertical" | "horizontal"

/** Where a driver finds its scrollport: the host's parent, the host itself, or a given element. */
export type NaosVirtualScrollerTarget = "parent" | "self" | HTMLElement

/** Edge the list stays pinned to: `"start"`, or `"end"` for chat and log feeds. */
export type NaosVirtualAnchor = "start" | "end"

/** Where `scrollToIndex()` places the item in the viewport. */
export type NaosVirtualScrollAlign = "start" | "center" | "end" | "nearest"

/** Options for `driver.scrollToIndex()`. */
export type NaosVirtualScrollToOptions = {
  align?: NaosVirtualScrollAlign
  behavior?: ScrollBehavior
}

/** Options for the container drivers. */
export type NaosVirtualDriverOptions = {
  layout: NaosVirtualLayout
  /** Scroller resolution mode or explicit scrollport element. Defaults to `"parent"`. */
  scroller?: NaosVirtualScrollerTarget
  /** Trailing overscan buffer in items. Defaults to `5`. */
  overscan?: number
  /** Pin scrolling to `"start"` (default) or `"end"` (chat / streaming feeds). */
  anchor?: NaosVirtualAnchor
  /** Lifecycle abort signal used to disconnect observers and listeners. */
  signal?: AbortSignal
  /** Invoked when `start`, `end`, or `total` changes due to scroll, resize, or measurement. */
  onRange: () => void
}

/** Options for `scaledContainerDriver()`. */
export type NaosVirtualScaledDriverOptions = NaosVirtualDriverOptions & {
  /**
   * Scroll axis. Defaults to `"vertical"`. `containerDriver()` and `windowDriver()`
   * are vertical only; use `horizontalContainerDriver()` for inline-axis lists.
   */
  axis?: NaosVirtualAxis
  /** Maximum DOM scroll size in pixels before coordinate scaling engages. Defaults to `10_000_000`. */
  maxScrollSize?: number
}

/** Options for `windowDriver()`. The document viewport is the scroller. */
export type NaosVirtualWindowDriverOptions = Omit<NaosVirtualDriverOptions, "scroller">

/** Connects a layout to a scrollport and tracks the visible window. */
export type NaosVirtualDriver<Scroller extends HTMLElement | Window = HTMLElement> = {
  /** Current inclusive window start index. */
  readonly start: number
  /** Current exclusive window end index. */
  readonly end: number
  /** Current total content size in pixels. */
  readonly total: number
  /** Resolved scrollport element or window. */
  readonly scroller: Scroller
  /**
   * Updates the logical item count and recalculates the active window
   * synchronously. `shift` is the number of items inserted (positive) or removed
   * (negative) above the reader, directly above the item that was at index `at`
   * (by default at the start of the list). The driver scrolls by their size, so
   * the rows in the `anchorRange()` stay where they are.
   */
  setLength(count: number, shift?: number, at?: number): void
  /**
   * The visible items `[start, end)` that stay in place when `setLength()` gets
   * a `shift`. `undefined` when there is nothing to hold: the list isn't laid
   * out or lies below the viewport, it is pinned to its end, or, with
   * `anchor: "start"`, the reader is at its start and new items should show up.
   */
  anchorRange(): readonly [start: number, end: number] | undefined
  /** Computes alternating spacer and contiguous item-run segments for the current window. */
  segments(persistedIndices?: readonly number[]): NaosVirtualSegment[]
  /** Registers a mounted row element for measurement (no-op for fixed layouts). */
  observeRow(element: Element, index: number): void
  /** Unregisters a removed row element from measurement (no-op for fixed layouts). */
  unobserveRow(element: Element): void
  /** Scrolls the resolved scrollport so `index` is aligned within the viewport. */
  scrollToIndex(index: number, options?: NaosVirtualScrollToOptions): void
  /** Forces a geometry measurement and range refresh (useful after layout changes). */
  measure(): void
  /** Manually tears down observers and listeners (also triggered by `options.signal`). */
  destroy(): void
}
