export type NaosVirtualPadding = readonly [start: number, end: number]

export type NaosVirtualFixedOptions = {
  /** Spacing between adjacent items in pixels. Defaults to `0`. */
  gap?: number
  /** Leading and trailing content padding in pixels. Defaults to `[0, 0]`. */
  padding?: NaosVirtualPadding
}

export type NaosVirtualLayout = {
  /** Whether item sizes are measured dynamically instead of fixed. */
  readonly measured: boolean
  /** Current logical item count. */
  length(): number
  /** Updates the logical item count. `shift` is reserved for prepend anchoring in phase 2. */
  setLength(count: number, shift?: boolean): void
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
}

export type NaosVirtualSegment =
  | { readonly kind: "spacer"; readonly size: number }
  | { readonly kind: "items"; readonly start: number; readonly end: number }

export type NaosVirtualScrollerTarget = "parent" | "self" | HTMLElement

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
  /** Lifecycle abort signal used to disconnect observers and listeners. */
  signal?: AbortSignal
  /** Invoked when `start` or `end` changes due to scroll, resize, or `scrollToIndex`. */
  onRange: () => void
}

export type NaosVirtualDriver = {
  /** Current inclusive window start index. */
  readonly start: number
  /** Current exclusive window end index. */
  readonly end: number
  /** Current total content size in pixels. */
  readonly total: number
  /** Resolved scrollport element. */
  readonly scroller: HTMLElement
  /** Updates the logical item count and recalculates the active window synchronously. */
  setLength(count: number, shift?: boolean): void
  /** Computes alternating spacer and contiguous item-run segments for the current window. */
  segments(persistedIndices?: readonly number[]): NaosVirtualSegment[]
  /** Scrolls the resolved scrollport so `index` is aligned within the viewport. */
  scrollToIndex(index: number, options?: NaosVirtualScrollToOptions): void
  /** Forces a geometry measurement and range refresh (useful after layout changes). */
  measure(): void
  /** Manually tears down observers and listeners (also triggered by `options.signal`). */
  destroy(): void
}
