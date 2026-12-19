export type NaosVirtualPadding = readonly [start: number, end: number]

export type NaosVirtualFixedOptions = {
  /** Spacing between adjacent items in pixels. Defaults to `0`. */
  gap?: number
  /** Leading and trailing content padding in pixels. Defaults to `[0, 0]`. */
  padding?: NaosVirtualPadding
}

export type NaosVirtualMeasuredOptions = NaosVirtualFixedOptions

/** Internal bridge allowing measured layouts to attach row measurement and jump correction without bloating fixed-size bundles. */
export type NaosVirtualMeasureHooks = {
  /** Measure rows along the inline axis (widths) for horizontal drivers. */
  horizontal?: boolean
  getScrollOffset(): number
  setScrollOffset(px: number): void
  getViewportSize(): number
  isAnchorEnd(): boolean
  isPinnedToEnd(): boolean
  targetOffsetForIndex(index: number, align: NaosVirtualScrollAlign): number | null
  onLayoutChanged(): void
}

export type NaosVirtualRowMeasurer = {
  observe(element: Element, index: number): void
  unobserve(element: Element): void
  onScroll(): void
  /** Called right after the driver issued the programmatic scroll for `scrollToIndex`. */
  onScrollTo(index: number, align: NaosVirtualScrollAlign, smooth: boolean): void
  destroy(): void
}

export type NaosVirtualLayout = {
  /** Whether item sizes are measured dynamically instead of fixed. */
  readonly measured: boolean
  /** Current logical item count. */
  length(): number
  /**
   * Updates the logical item count. When `shift` is true, treats the count delta
   * as an insertion/removal at the start of the list (prepends) and returns the
   * pixel delta to apply to the scroll offset to keep the viewport anchored.
   */
  setLength(count: number, shift?: boolean): number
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

export type NaosVirtualSegment =
  | { readonly kind: "spacer"; readonly size: number }
  | { readonly kind: "items"; readonly start: number; readonly end: number }

export type NaosVirtualAxis = "vertical" | "horizontal"

export type NaosVirtualScrollerTarget = "parent" | "self" | HTMLElement

export type NaosVirtualAnchor = "start" | "end"

export type NaosVirtualScrollAlign = "start" | "center" | "end" | "nearest"

export type NaosVirtualScrollToOptions = {
  align?: NaosVirtualScrollAlign
  behavior?: ScrollBehavior
}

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

export type NaosVirtualScaledDriverOptions = NaosVirtualDriverOptions & {
  /**
   * Scroll axis. Defaults to `"vertical"`. `containerDriver()` and `windowDriver()`
   * are vertical only; use `horizontalContainerDriver()` for inline-axis lists.
   */
  axis?: NaosVirtualAxis
  /** Maximum DOM scroll size in pixels before coordinate scaling engages. Defaults to `10_000_000`. */
  maxScrollSize?: number
}

export type NaosVirtualWindowDriverOptions = Omit<NaosVirtualDriverOptions, "scroller">

export type NaosVirtualDriver<Scroller extends HTMLElement | Window = HTMLElement> = {
  /** Current inclusive window start index. */
  readonly start: number
  /** Current exclusive window end index. */
  readonly end: number
  /** Current total content size in pixels. */
  readonly total: number
  /** Resolved scrollport element or window. */
  readonly scroller: Scroller
  /** Updates the logical item count and recalculates the active window synchronously. */
  setLength(count: number, shift?: boolean): void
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
