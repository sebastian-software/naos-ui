import type {
  NaosVirtualLayout,
  NaosVirtualMeasureHooks,
  NaosVirtualRowMeasurer,
  NaosVirtualScrollAlign,
} from "./types.js"

const UNMEASURED = -1
const MIN_MEDIAN_SAMPLES = 8
const SIZE_EPSILON = 0.01
const SCROLL_END_FALLBACK_MS = 160

function isIosTouchPlatform(): boolean {
  const nav = globalThis.navigator
  if (!nav) return false
  return (
    /iP(hone|ad|od)/.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1)
  )
}

/**
 * Dynamic-size layout backed by a `Float64Array` size cache and a 1-indexed
 * Fenwick tree (Binary Indexed Tree) for O(log n) updates, prefix sums, and
 * binary-lifting offset lookups.
 *
 * Algorithms are inspired by virtua (MIT): Fenwick prefix sums, median default
 * estimation once measured content exceeds the viewport, prepend `shift`, and
 * jump-based scroll correction with batched ResizeObserver measurement.
 */
export function measuredLayout(initialEstimate: number): NaosVirtualLayout {
  if (!(initialEstimate > 0 && initialEstimate < Infinity)) throw new RangeError("Invalid estimate")

  let gap = 0
  let count = 0
  let highestBit = 0
  let estimate = initialEstimate
  let sizes = new Float64Array(0)
  let tree = new Float64Array(1)
  let measuredCount = 0
  let measuredSum = 0
  let medianAdopted = false
  /** Lets a bound measurer move its row indices along with a shifted `setLength`. */
  let shiftRows: ((by: number, at: number) => void) | undefined
  /** Row that the last `setLength` holds in place, if any. */
  let heldRow = -1

  function updateHighestBit(): void {
    highestBit = count > 0 ? 1 << (31 - Math.clz32(count)) : 0
  }

  function ensureCapacity(needed: number): void {
    if (needed <= sizes.length) return
    let nextCap = sizes.length || 64
    while (nextCap < needed) nextCap *= 2
    const nextSizes = new Float64Array(nextCap)
    nextSizes.fill(UNMEASURED)
    nextSizes.set(sizes)
    sizes = nextSizes
    const nextTree = new Float64Array(nextCap + 1)
    nextTree.set(tree)
    tree = nextTree
  }

  /** Populates Fenwick tree nodes in `[from, to]` in O(Δ + log n) time (O(n) for `[1, count]`). */
  function fillTree(from: number, to: number): void {
    for (let i = from; i <= to; i += 1) {
      const raw = sizes[i - 1]!
      let sum = (raw === UNMEASURED ? estimate : raw) + gap
      for (let child = 1; child < (i & -i); child <<= 1) sum += tree[i - child]!
      tree[i] = sum
    }
    updateHighestBit()
  }

  function bitAdd(index0: number, delta: number): void {
    for (let i = index0 + 1; i <= count; i += i & -i) {
      tree[i]! += delta
    }
  }

  function bitPrefixSum(exclusiveEnd: number): number {
    let sum = 0
    for (let i = exclusiveEnd; i > 0; i -= i & -i) {
      sum += tree[i]!
    }
    return sum
  }

  /** Largest index in `[0, count]` whose prefix sum is `<= targetPx` in O(log n). */
  function bitFindIndex(targetPx: number): number {
    if (targetPx <= 0) return 0
    let idx = 0
    let acc = 0
    for (let bit = highestBit; bit > 0; bit >>= 1) {
      const next = idx + bit
      if (next <= count && acc + tree[next]! <= targetPx) {
        idx = next
        acc += tree[next]!
      }
    }
    return idx
  }

  function forgetMeasured(from: number, to: number): void {
    for (let i = from; i < to; i += 1) {
      const raw = sizes[i]!
      if (raw !== UNMEASURED) {
        measuredCount -= 1
        measuredSum -= raw
      }
    }
  }

  function setLength(nextRaw: number, shift = 0, at = Math.max(0, -shift)): number {
    const nextCount = nextRaw > 0 && nextRaw < Infinity ? Math.floor(nextRaw) : 0
    // All rows move at the start of the list, wherever the change was: the rows
    // around the reader keep their sizes. Then the end grows or shrinks to the
    // new count. Slots past the count always stay unmeasured.
    const by = at < count ? Math.max(-count, shift) : 0
    const added = Math.max(0, by)
    const moved = count + by
    const before = offset(at)

    ensureCapacity(Math.max(nextCount, moved))
    if (by) {
      forgetMeasured(0, added - by)
      sizes.copyWithin(added, added - by, count)
      sizes.fill(UNMEASURED, 0, added)
      sizes.fill(UNMEASURED, moved, count)
      shiftRows?.(by, at)
    }
    forgetMeasured(nextCount, moved)
    sizes.fill(UNMEASURED, nextCount, Math.max(nextCount, moved))
    fillTree(by ? 1 : count + 1, (count = nextCount))
    heldRow = at + shift
    return offset(heldRow) - before
  }

  function setGap(px: number): number {
    const delta = px - gap
    gap = px
    fillTree(1, count)
    return delta
  }

  function setSize(index: number, rawPx: number): number {
    if (index < 0 || index >= count || !Number.isFinite(rawPx)) return 0
    const prevPx = size(index)
    let nextPx = rawPx > 0 ? rawPx : 0
    // Keep the size the tree holds, so skipped changes add up until they count.
    if (Math.abs(nextPx - prevPx) <= SIZE_EPSILON) nextPx = prevPx
    const delta = nextPx - prevPx

    if (sizes[index] === UNMEASURED) {
      measuredCount += 1
      measuredSum += prevPx
    }
    measuredSum += delta
    sizes[index] = nextPx
    if (delta) bitAdd(index, delta)
    return delta
  }

  /** Forgets the measured size at `index` so it falls back to the estimate. */
  function clearSize(index: number): void {
    if (index < 0 || index >= count) return
    const raw = sizes[index]!
    if (raw === UNMEASURED) return
    measuredCount -= 1
    measuredSum -= raw
    sizes[index] = UNMEASURED
    bitAdd(index, estimate - raw)
  }

  function size(index: number): number {
    if (index < 0 || index >= count) return 0
    const raw = sizes[index]!
    return raw === UNMEASURED ? estimate : raw
  }

  function offset(index: number): number {
    return index < count ? bitPrefixSum(index) : count && bitPrefixSum(count) - gap
  }

  const total = (): number => offset(count)

  function findIndex(px: number): number {
    return Math.max(0, Math.min(count - 1, bitFindIndex(px)))
  }

  function range(startPx: number, endPx: number): readonly [number, number] {
    if (count === 0 || endPx <= startPx) return [0, 0]
    const start = bitFindIndex(startPx)
    const idx = bitFindIndex(endPx)
    const end = idx < count && bitPrefixSum(idx) < endPx ? idx + 1 : idx
    return [start, Math.max(start, end)]
  }

  function adoptMedian(viewportPx: number): boolean {
    if (medianAdopted || measuredCount < MIN_MEDIAN_SAMPLES) return false
    if (viewportPx > 0 && measuredSum < viewportPx) return false

    const samples: number[] = []
    for (let i = 0; i < count; i += 1) {
      const raw = sizes[i]!
      if (raw > 0) samples.push(raw)
    }
    if (samples.length < MIN_MEDIAN_SAMPLES) return false

    samples.sort((a, b) => a - b)
    // Both middle samples are the same one for an odd count.
    const median = (samples[(samples.length - 1) >> 1]! + samples[samples.length >> 1]!) / 2
    medianAdopted = true

    if (median > 0 && Math.abs(median - estimate) >= 1) {
      estimate = median
      fillTree(1, count)
      return true
    }
    return false
  }

  function bindMeasurer(
    target: EventTarget,
    hooks: NaosVirtualMeasureHooks,
  ): NaosVirtualRowMeasurer {
    const indexByElement = new WeakMap<Element, number>()
    const sizeByElement = new WeakMap<Element, number>()
    const elementAt = new Map<number, Element>()
    const observed = new Set<Element>()
    const watchIosTouch = isIosTouchPlatform()
    let pendingJump = 0
    let deferringJump = false
    let scrollEndTimer: ReturnType<typeof setTimeout> | undefined
    let pendingAlign: { index: number; align: NaosVirtualScrollAlign; remaining: number } | null =
      null
    // Scroll offset last written by the driver or measurer; any other offset
    // seen in a scroll event means the user scrolled away from `pendingAlign`.
    let alignAt = 0
    // The closest end that the list had during a smooth jump, until the user
    // turns back.
    let nearestEnd = Infinity
    let layoutChangeQueued = false
    let destroyed = false

    /**
     * Drops `pendingAlign` once the user scrolled away from it. Rows shorter
     * than their estimate can move the end of the scroller above the target;
     * the browser then scrolls there on its own.
     */
    function onScroll(programmatic?: boolean): void {
      if (deferringJump) {
        if (programmatic) return
        bumpScrollEndFallback()
        followEnd()
      } else if (programmatic) alignAt = hooks.getScrollOffset()
      else if (
        // Without a target, scrolling reads no layout here.
        pendingAlign &&
        Math.abs(hooks.getScrollOffset() - Math.min(alignAt, hooks.getMaxScrollOffset())) > 1
      ) {
        pendingAlign = null
      }
    }

    /** Notes where a smooth jump can end by itself, until the user turns back. */
    function followEnd(): void {
      // WebKit can go back to the nearest end when the next one is already there.
      const isOnWay = hooks.isRunning(true) || Math.abs(hooks.getScrollOffset() - nearestEnd) <= 1
      nearestEnd = isOnWay ? Math.min(nearestEnd, hooks.getMaxScrollOffset()) : Infinity
    }

    function flushPendingJump(): void {
      if (pendingJump === 0) return
      const delta = pendingJump
      pendingJump = 0
      hooks.setScrollOffset(hooks.getScrollOffset() + delta, delta)
      alignAt = hooks.getScrollOffset()
    }

    function finishDeferral(): void {
      clearTimeout(scrollEndTimer)
      if (!deferringJump) return
      deferringJump = false
      // Smooth scrolls end where `scrollToIndex` aimed; anywhere else means
      // the user took over mid-flight. WebKit can also end them where the end of
      // the list was on the way.
      const px = hooks.getScrollOffset()
      if (px < nearestEnd - 1 || px > alignAt + 1) onScroll()
      flushPendingJump()
      alignAt = hooks.getScrollOffset()
      // Rows measured on the way can have moved the target.
      realign()
    }

    /** Scrolls on when the row that a jump goes to isn't where it was. */
    function realign(): void {
      if (!pendingAlign || deferringJump) return
      const nextTop = hooks.targetOffsetForIndex(pendingAlign.index, pendingAlign.align)
      if (nextTop !== null && Math.abs(nextTop - hooks.getScrollOffset()) > 1) {
        hooks.setScrollOffset(nextTop)
        alignAt = hooks.getScrollOffset()
      }
      if (--pendingAlign.remaining <= 0) pendingAlign = null
    }

    function bumpScrollEndFallback(): void {
      clearTimeout(scrollEndTimer)
      // On a busy page, a smooth jump can stand still for longer. A correction
      // would stop it.
      scrollEndTimer = setTimeout(
        () => (hooks.isRunning() ? bumpScrollEndFallback() : finishDeferral()),
        SCROLL_END_FALLBACK_MS,
      )
    }

    function handleTouchEnd(): void {
      deferringJump = true
      bumpScrollEndFallback()
    }

    // Sizes moved with the shift; keep observed rows on the same items.
    shiftRows = (by, at) => {
      elementAt.clear()
      for (const element of observed) {
        const index = indexByElement.get(element)! + by
        indexByElement.set(element, index)
        elementAt.set(index, element)
      }
      // The target of a jump is gone when the row held in its place comes after it.
      if (pendingAlign && (pendingAlign.index += by) < at + by) pendingAlign = null
    }

    function listen(add: boolean): void {
      if (!watchIosTouch) return
      const method = add ? "addEventListener" : "removeEventListener"
      const opts = { passive: true }
      target[method]("touchend", handleTouchEnd, opts)
      target[method]("touchcancel", handleTouchEnd, opts)
    }

    listen(true)

    function applyMeasurements(entries: readonly ResizeObserverEntry[]): void {
      if (destroyed || count === 0) return
      // The `scroll` to this end can come when the next one is already there.
      if (deferringJump) followEnd()
      // Batch DOM reads before writing layout or scroll position.
      const anchorScroll = hooks.getScrollOffset()
      const viewport = hooks.getViewportSize()
      const anchorIndex = findIndex(anchorScroll)
      const anchorOffsetBefore = offset(anchorIndex)
      const measuredPairs: Array<[number, number]> = []
      // Rows extend along the scroll axis: columns of a horizontal driver by width.
      const horizontal = hooks.horizontal

      for (const entry of entries) {
        const idx = indexByElement.get(entry.target)
        if (!(idx! >= 0 && idx! < count)) continue
        const box = entry.borderBoxSize?.[0]
        const rect = horizontal ? "width" : "height"
        const px =
          (horizontal ? box?.inlineSize : box?.blockSize) ||
          entry.contentRect[rect] ||
          entry.target.getBoundingClientRect()[rect]
        // Rows of a hidden list have no size yet, or keep the one they had.
        if (!px && hooks.isHidden()) continue
        sizeByElement.set(entry.target, px)
        measuredPairs.push([idx!, px])
      }

      if (measuredPairs.length === 0) return

      const pinEnd = hooks.isPinnedToEnd()
      // A list kept at its end goes there once its rows show, even when they
      // have the estimated size.
      let changed = pinEnd
      const totalBefore = total()
      const anchorSizeBefore = size(anchorIndex)

      for (const [idx, px] of measuredPairs) {
        if (setSize(idx, px) !== 0) changed = true
      }
      if (adoptMedian(viewport)) changed = true

      // Correct the jump once, from the anchor's position before and after the
      // whole batch: per-row offsets read mid-batch already include earlier
      // rows' deltas. A row straddling the top edge is compensated as well.
      if (pinEnd) {
        pendingJump += total() - totalBefore
      } else if (changed && anchorScroll > 0) {
        pendingJump += offset(anchorIndex) - anchorOffsetBefore
        if (anchorOffsetBefore < anchorScroll) pendingJump += size(anchorIndex) - anchorSizeBefore
      }

      // A smooth jump to the end has arrived once the list is pinned there.
      if (!deferringJump || pinEnd) flushPendingJump()
      else if (pendingJump !== 0) bumpScrollEndFallback()
      realign()

      if (changed) hooks.onLayoutChanged(pendingJump)
    }

    const ro = globalThis.ResizeObserver ? new ResizeObserver(applyMeasurements) : undefined

    return {
      observe(element: Element, index: number): void {
        if (destroyed) return
        const prevIndex = indexByElement.get(element)
        indexByElement.set(element, index)
        if (prevIndex !== undefined && prevIndex !== index) {
          if (!layoutChangeQueued) {
            layoutChangeQueued = true
            const row = heldRow
            const before = offset(row)
            queueMicrotask(() => {
              layoutChangeQueued = false
              // Sizes carried around above the held row moved it.
              pendingJump += offset(row) - before
              if (!deferringJump) flushPendingJump()
              if (!destroyed) hooks.onLayoutChanged(pendingJump)
            })
          }
          // A retained row moved (sort, filter, insert). The old index now holds
          // another item: unless a row already claimed it, fall back to the
          // estimate there. ResizeObserver won't fire again for an unchanged
          // size, so carry the row's measured size to its new index.
          if (elementAt.get(prevIndex) === element) {
            elementAt.delete(prevIndex)
            clearSize(prevIndex)
          }
          const px = sizeByElement.get(element)
          if (px !== undefined) setSize(index, px)
        }
        elementAt.set(index, element)
        if (ro && !observed.has(element)) {
          observed.add(element)
          ro.observe(element)
        }
      },
      unobserve(element: Element): void {
        if (!observed.delete(element)) return
        const index = indexByElement.get(element)
        if (index !== undefined && elementAt.get(index) === element) elementAt.delete(index)
        indexByElement.delete(element)
        ro?.unobserve(element)
      },
      onScroll,
      onScrollEnd: finishDeferral,
      onScrollTo(index: number, align: NaosVirtualScrollAlign, smooth: boolean): void {
        pendingAlign = { index, align, remaining: smooth ? 3 : 2 }
        // A smooth scroll is still at its start; remember where it is headed.
        const smoothTarget = smooth ? hooks.targetOffsetForIndex(index, align) : null
        alignAt = smoothTarget ?? hooks.getScrollOffset()
        nearestEnd = Infinity
        if (smooth) {
          deferringJump = true
          bumpScrollEndFallback()
        }
      },
      destroy(): void {
        if (destroyed) return
        destroyed = true
        clearTimeout(scrollEndTimer)
        listen(false)
        observed.clear()
        elementAt.clear()
        shiftRows = undefined
        ro?.disconnect()
      },
    }
  }

  return {
    measured: true,
    length: () => count,
    setLength,
    setGap,
    setSize,
    size,
    offset,
    total,
    findIndex,
    range,
    adoptMedian,
    bindMeasurer,
  }
}
