import type {
  NaosVirtualLayout,
  NaosVirtualMeasureHooks,
  NaosVirtualMeasuredOptions,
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
    /iP(hone|ad|od)/.test(nav.userAgent) ||
    (nav.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1)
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
export function measuredLayout(
  initialEstimate: number,
  options?: NaosVirtualMeasuredOptions,
): NaosVirtualLayout {
  if (!Number.isFinite(initialEstimate) || initialEstimate <= 0) {
    throw new RangeError(
      `measuredLayout estimate must be a positive finite number, got ${initialEstimate}.`,
    )
  }
  const gap = options?.gap ?? 0
  if (!Number.isFinite(gap) || gap < 0) {
    throw new RangeError(`measuredLayout gap must be a non-negative finite number, got ${gap}.`)
  }
  const paddingStart = options?.padding?.[0] ?? 0
  const paddingEnd = options?.padding?.[1] ?? 0
  if (
    !Number.isFinite(paddingStart) ||
    paddingStart < 0 ||
    !Number.isFinite(paddingEnd) ||
    paddingEnd < 0
  ) {
    throw new RangeError("measuredLayout padding values must be non-negative finite numbers.")
  }

  let count = 0
  let highestBit = 0
  let estimate = initialEstimate
  let sizes = new Float64Array(0)
  let tree = new Float64Array(1)
  let measuredCount = 0
  let measuredSum = 0
  let medianAdopted = false
  /** Lets a bound measurer move its row indices along with a shifted `setLength`. */
  let shiftRows: ((delta: number) => void) | undefined

  function updateHighestBit(): void {
    let bit = 1
    while (bit << 1 <= count) bit <<= 1
    highestBit = count > 0 ? bit : 0
  }

  function ensureCapacity(needed: number): void {
    if (needed <= sizes.length) return
    let nextCap = sizes.length || 64
    while (nextCap < needed) nextCap *= 2
    const nextSizes = new Float64Array(nextCap)
    nextSizes.fill(UNMEASURED)
    nextSizes.set(sizes)
    sizes = nextSizes
    tree = new Float64Array(nextCap + 1)
  }

  /** Rebuilds the entire Fenwick tree in O(n) linear time. */
  function rebuildTree(): void {
    for (let i = 1; i <= count; i += 1) {
      const raw = sizes[i - 1]!
      tree[i] = (raw === UNMEASURED ? estimate : raw) + gap
    }
    for (let i = 1; i <= count; i += 1) {
      const parent = i + (i & -i)
      if (parent <= count) tree[parent]! += tree[i]!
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
    if (targetPx <= 0 || count === 0) return 0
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

  function setLength(nextRaw: number, shift = false): number {
    const nextCount = Number.isFinite(nextRaw) && nextRaw > 0 ? Math.floor(nextRaw) : 0
    if (nextCount === count) return 0

    const prevCount = count
    const prevTotal = total()

    if (nextCount === 0) {
      sizes.fill(UNMEASURED, 0, prevCount)
      count = 0
      measuredCount = 0
      measuredSum = 0
      highestBit = 0
      return shift ? total() - prevTotal : 0
    }

    ensureCapacity(nextCount)

    if (shift) {
      const delta = nextCount - prevCount
      if (delta > 0) {
        sizes.copyWithin(delta, 0, prevCount)
        sizes.fill(UNMEASURED, 0, delta)
      } else {
        const dropped = -delta
        for (let i = 0; i < dropped; i += 1) {
          const raw = sizes[i]!
          if (raw !== UNMEASURED) {
            measuredCount -= 1
            measuredSum -= raw
          }
        }
        sizes.copyWithin(0, dropped, prevCount)
        sizes.fill(UNMEASURED, nextCount, prevCount)
      }
    } else if (nextCount > prevCount) {
      sizes.fill(UNMEASURED, prevCount, nextCount)
    } else {
      for (let i = nextCount; i < prevCount; i += 1) {
        const raw = sizes[i]!
        if (raw !== UNMEASURED) {
          measuredCount -= 1
          measuredSum -= raw
        }
      }
      sizes.fill(UNMEASURED, nextCount, prevCount)
    }

    count = nextCount
    rebuildTree()
    if (shift) shiftRows?.(nextCount - prevCount)
    return shift ? total() - prevTotal : 0
  }

  function setSize(index: number, rawPx: number): number {
    if (index < 0 || index >= count || !Number.isFinite(rawPx)) return 0
    const nextPx = rawPx > 0 ? rawPx : 0
    const prevRaw = sizes[index]!
    const prevEffective = prevRaw === UNMEASURED ? estimate : prevRaw
    const delta = nextPx - prevEffective

    if (prevRaw === UNMEASURED) {
      measuredCount += 1
      measuredSum += nextPx
    } else {
      measuredSum += nextPx - prevRaw
    }
    sizes[index] = nextPx

    if (Math.abs(delta) > SIZE_EPSILON) {
      bitAdd(index, delta)
      return delta
    }
    return 0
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
    if (index <= 0 || count === 0) return paddingStart
    if (index >= count) return paddingStart + bitPrefixSum(count) - gap
    return paddingStart + bitPrefixSum(index)
  }

  function total(): number {
    if (count === 0) return paddingStart + paddingEnd
    return paddingStart + bitPrefixSum(count) - gap + paddingEnd
  }

  function findIndex(px: number): number {
    if (count === 0 || px <= paddingStart) return 0
    const idx = bitFindIndex(px - paddingStart)
    return idx >= count ? count - 1 : idx
  }

  function range(startPx: number, endPx: number): readonly [number, number] {
    if (count === 0 || endPx <= startPx) return [0, 0]
    const rawStart = bitFindIndex(startPx - paddingStart + gap)
    const start = rawStart >= count ? count : rawStart

    let end: number
    if (endPx <= paddingStart) {
      end = 0
    } else {
      const target = endPx - paddingStart
      const idx = bitFindIndex(target)
      end = idx < count && bitPrefixSum(idx) < target ? idx + 1 : idx
    }
    if (end < start) end = start
    if (end > count) end = count
    return [start, end]
  }

  function adoptMedian(viewportPx: number): boolean {
    if (medianAdopted || measuredCount < MIN_MEDIAN_SAMPLES) return false
    if (viewportPx > 0 && measuredSum < viewportPx) return false

    const samples: number[] = []
    for (let i = 0; i < count; i += 1) {
      const raw = sizes[i]!
      if (raw !== UNMEASURED && raw > 0) samples.push(raw)
    }
    if (samples.length < MIN_MEDIAN_SAMPLES) return false

    samples.sort((a, b) => a - b)
    const mid = samples.length >> 1
    const median =
      samples.length % 2 === 1 ? samples[mid]! : (samples[mid - 1]! + samples[mid]!) / 2
    medianAdopted = true

    if (median > 0 && Math.abs(median - estimate) >= 1) {
      estimate = median
      rebuildTree()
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
    let layoutChangeQueued = false
    let destroyed = false

    function flushPendingJump(): void {
      if (destroyed || pendingJump === 0) return
      const delta = pendingJump
      pendingJump = 0
      hooks.setScrollOffset(hooks.getScrollOffset() + delta)
      alignAt = hooks.getScrollOffset()
    }

    function finishDeferral(): void {
      if (scrollEndTimer !== undefined) {
        clearTimeout(scrollEndTimer)
        scrollEndTimer = undefined
      }
      if (!deferringJump) return
      deferringJump = false
      // Smooth scrolls end where `scrollToIndex` aimed; anywhere else means
      // the user took over mid-flight.
      if (pendingAlign && Math.abs(hooks.getScrollOffset() - alignAt) > 1) pendingAlign = null
      flushPendingJump()
      alignAt = hooks.getScrollOffset()
    }

    function bumpScrollEndFallback(): void {
      if (!deferringJump) return
      if (scrollEndTimer !== undefined) clearTimeout(scrollEndTimer)
      scrollEndTimer = setTimeout(finishDeferral, SCROLL_END_FALLBACK_MS)
    }

    function handleTouchEnd(): void {
      if (destroyed) return
      deferringJump = true
      bumpScrollEndFallback()
    }

    // Sizes moved with the shift; keep observed rows on the same items.
    shiftRows = (delta) => {
      elementAt.clear()
      for (const element of observed) {
        const index = indexByElement.get(element)! + delta
        indexByElement.set(element, index)
        elementAt.set(index, element)
      }
    }

    target.addEventListener("scrollend", finishDeferral, { passive: true })
    if (watchIosTouch) {
      target.addEventListener("touchend", handleTouchEnd, { passive: true })
      target.addEventListener("touchcancel", handleTouchEnd, { passive: true })
    }

    function applyMeasurements(entries: readonly ResizeObserverEntry[]): void {
      if (destroyed || count === 0) return
      // Batch DOM reads before writing layout or scroll position.
      const anchorScroll = hooks.getScrollOffset()
      const viewport = hooks.getViewportSize()
      const anchorIndex = findIndex(anchorScroll)
      const anchorOffsetBefore = offset(anchorIndex)
      const measuredPairs: Array<[number, number]> = []
      // Rows extend along the scroll axis: columns of a horizontal driver by width.
      const horizontal = hooks.horizontal

      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i]!
        const idx = indexByElement.get(entry.target)
        if (idx === undefined || idx < 0 || idx >= count) continue
        const box = entry.borderBoxSize?.[0]
        const rect = horizontal ? "width" : "height"
        const px =
          (horizontal ? box?.inlineSize : box?.blockSize) ||
          entry.contentRect[rect] ||
          entry.target.getBoundingClientRect()[rect]
        sizeByElement.set(entry.target, px)
        measuredPairs.push([idx, px])
      }

      if (measuredPairs.length === 0) return

      let changed = false
      const pinEnd = hooks.isAnchorEnd() && hooks.isPinnedToEnd()
      const totalBefore = total()
      const anchorSizeBefore = size(anchorIndex)

      for (let i = 0; i < measuredPairs.length; i += 1) {
        const [idx, px] = measuredPairs[i]!
        if (setSize(idx, px) !== 0) changed = true
      }
      if (adoptMedian(viewport)) changed = true

      // Correct the jump once, from the anchor's position before and after the
      // whole batch: per-row offsets read mid-batch already include earlier
      // rows' deltas. A row straddling the top edge is compensated as well.
      if (changed && pinEnd) {
        pendingJump += total() - totalBefore
      } else if (changed && anchorScroll > 0) {
        pendingJump += offset(anchorIndex) - anchorOffsetBefore
        if (anchorOffsetBefore < anchorScroll) pendingJump += size(anchorIndex) - anchorSizeBefore
      }

      if (pendingJump !== 0) {
        if (deferringJump) {
          bumpScrollEndFallback()
        } else {
          flushPendingJump()
        }
      }

      if (pendingAlign && !deferringJump) {
        const { index, align, remaining } = pendingAlign
        const nextTop = hooks.targetOffsetForIndex(index, align)
        if (nextTop !== null && Math.abs(nextTop - hooks.getScrollOffset()) > 1) {
          hooks.setScrollOffset(nextTop)
          alignAt = hooks.getScrollOffset()
        }
        pendingAlign = remaining > 1 ? { index, align, remaining: remaining - 1 } : null
      }

      if (changed) {
        hooks.onLayoutChanged()
      }
    }

    const ro =
      typeof ResizeObserver === "function"
        ? new ResizeObserver((entries) => applyMeasurements(entries))
        : undefined

    return {
      observe(element: Element, index: number): void {
        if (destroyed) return
        const prevIndex = indexByElement.get(element)
        indexByElement.set(element, index)
        if (prevIndex !== undefined && prevIndex !== index) {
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
          if (!layoutChangeQueued) {
            layoutChangeQueued = true
            queueMicrotask(() => {
              layoutChangeQueued = false
              if (!destroyed) hooks.onLayoutChanged()
            })
          }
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
      onScroll(): void {
        if (deferringJump) bumpScrollEndFallback()
        else if (pendingAlign && Math.abs(hooks.getScrollOffset() - alignAt) > 1)
          pendingAlign = null
      },
      onScrollTo(index: number, align: NaosVirtualScrollAlign, smooth: boolean): void {
        pendingAlign = { index, align, remaining: 2 }
        // A smooth scroll is still at its start; remember where it is headed.
        const smoothTarget = smooth ? hooks.targetOffsetForIndex(index, align) : null
        alignAt = smoothTarget ?? hooks.getScrollOffset()
        if (smooth) {
          deferringJump = true
          bumpScrollEndFallback()
        }
      },
      destroy(): void {
        if (destroyed) return
        destroyed = true
        pendingJump = 0
        pendingAlign = null
        if (scrollEndTimer !== undefined) {
          clearTimeout(scrollEndTimer)
          scrollEndTimer = undefined
        }
        target.removeEventListener("scrollend", finishDeferral)
        if (watchIosTouch) {
          target.removeEventListener("touchend", handleTouchEnd)
          target.removeEventListener("touchcancel", handleTouchEnd)
        }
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
