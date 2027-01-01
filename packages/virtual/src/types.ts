/** Internal bridge allowing measured layouts to attach row measurement and jump correction without bloating fixed-size bundles. */
export type NaosVirtualMeasureHooks = {
  /** Measure rows along the inline axis (widths) for horizontal drivers. */
  horizontal?: boolean
  getScrollOffset(): number
  /** The largest scroll offset the rendered rows allow right now. */
  getMaxScrollOffset(): number
  /** Scrolls to `px`. `correction` is the jump that `px` adds to `getScrollOffset()`, if any. */
  setScrollOffset(px: number, correction?: number): void
  getViewportSize(): number
  /** Whether an `anchor: "end"` list is at its end and stays there. */
  isPinnedToEnd(): boolean
  isHidden(): boolean
  /**
   * Whether a smooth jump is on its way. Any other scroll would stop it. With
   * `untilEnd`, it is until its `scrollend`, unless the reader turns back.
   */
  isRunning(untilEnd?: boolean): boolean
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
  /** Applies the corrections that waited for the scroll to end. */
  onScrollEnd(): void
  /** Called right after the driver issued the programmatic scroll for `scrollToIndex`. */
  onScrollTo(index: number, align: NaosVirtualScrollAlign, smooth: boolean): void
  destroy(): void
}

/**
 * Item geometry engine shared by the drivers. Get one from `fixedLayout()` or
 * `measuredLayout()` instead of writing your own: a minor release may add
 * members.
 */
export type NaosVirtualLayout = {
  /** Whether item sizes are measured dynamically instead of fixed. */
  readonly measured: boolean
  /** Current logical item count. */
  length(): number
  /**
   * Updates the logical item count. `shift` is the number of items added
   * (positive) or removed (negative) above the item that was at index `at`, by
   * default the first one that stays. The rest of the count change happens
   * below it. Returns how far that item moved in pixels.
   */
  setLength(count: number, shift?: number, at?: number): number
  /**
   * Sets the spacing between adjacent items to what the driver found after a
   * rendered one of `rowSize`, and returns how much further apart items start
   * now. A fixed layout takes `rowSize` over, so its size may include the spacing.
   */
  setGap(px: number, rowSize: number): number
  /** Records a measured block size for `index` and returns the delta in pixels. */
  setSize(index: number, size: number): number
  /** Size of a single item in pixels, without the spacing around it. */
  size(index: number): number
  /** Start offset of `index`, counted from the start of the first item. */
  offset(index: number): number
  /** Size from the start of the first item to the end of the last one. */
  total(): number
  /** Logical item index at content coordinate `px`. */
  findIndex(px: number): number
  /** Half-open item range `[start, end)` intersecting `[startPx, endPx)`. */
  range(startPx: number, endPx: number): readonly [start: number, end: number]
  /**
   * Switches unmeasured item estimates to the median of measured sizes once enough content is measured.
   *
   * @internal Measured layouts call it themselves. May change in any release.
   */
  adoptMedian?(viewportPx: number): boolean
  /**
   * Attaches batched row ResizeObserver, jump correction, and iOS/smooth deferral for measured layouts.
   *
   * @internal Called by the drivers. May change in any release.
   */
  bindMeasurer?(target: EventTarget, hooks: NaosVirtualMeasureHooks): NaosVirtualRowMeasurer
}

/** One part of the rendered window: a spacer, or a contiguous run of items `[start, end)`. */
export type NaosVirtualSegment =
  | { readonly kind: "spacer"; readonly size: number }
  | { readonly kind: "items"; readonly start: number; readonly end: number }

/** Where a driver finds its scrollport: the host's parent, the host itself, or a given element. */
export type NaosVirtualScrollerTarget = "parent" | "self" | HTMLElement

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
  anchor?: "start" | "end"
  /** Lifecycle abort signal used to disconnect observers and listeners. */
  signal?: AbortSignal
  /** Invoked when `start`, `end`, or `total` changes due to scroll, resize, or measurement. */
  onRange: () => void
}

/** Options for `scaledContainerDriver()`. */
export type NaosVirtualScaledDriverOptions = NaosVirtualDriverOptions & {
  /**
   * Scroll axis. Defaults to `"vertical"`. `containerDriver()` and `windowDriver()`
   * are vertical only.
   */
  axis?: "vertical" | "horizontal"
  /** Maximum DOM scroll size in pixels before coordinate scaling engages. Defaults to `10_000_000`. */
  maxScrollSize?: number
}

/** Options for `windowDriver()`. The document viewport is the scroller. */
export type NaosVirtualWindowDriverOptions = Omit<NaosVirtualDriverOptions, "scroller">

/**
 * Connects a layout to a scrollport and tracks the visible window. Get one from
 * a driver function: a minor release may add members.
 */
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
   * synchronously. To hold an item in place, pass how far its index moves as
   * `shift`: the number of items added (positive) or removed (negative) above
   * it. The driver then scrolls by their size, unless `anchorRange()` is
   * `undefined`. `at` is the item's index before the change. Measured rows need
   * it when items changed anywhere else than at the start of the list.
   * `syncItems()` finds both.
   */
  setLength(count: number, shift?: number, at?: number): void
  /**
   * The visible items `[start, end)` that stay in place when `setLength()` gets
   * a `shift`, from the first one below the `scroll-padding` on. `undefined` when
   * there is nothing to hold: the list isn't laid out, is hidden, or lies below
   * the viewport, it is pinned to its end, or, with `anchor: "start"`, the reader
   * is at its start and new items should show up. Also while a smooth
   * `scrollToIndex()` runs, which a correction would stop.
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
