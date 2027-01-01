import {
  boxOf,
  isHiddenList,
  isVirtualOff,
  resolveHorizontalScroller,
  resolveScroller,
  sizeOf,
  syncHorizontalSpacer,
  syncSpacer,
  zoomOf,
} from "./dom.js"
import { goesOn, isSmooth, roundingOf, scrollPadding, scrollState } from "./scroll-state.js"
import { computeVirtualSegments } from "./segments.js"
import { EXACT_PX, trackSpacing } from "./spacing.js"
import type {
  NaosVirtualDriver,
  NaosVirtualScaledDriverOptions,
  NaosVirtualScrollAlign,
  NaosVirtualScrollToOptions,
  NaosVirtualSegment,
} from "./types.js"

const DEFAULT_OVERSCAN = 5
const DEFAULT_MAX_SCROLL_SIZE = 10_000_000
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"
const PIN_END_THRESHOLD_PX = 2
/** Scaled scroll steps up to this many viewports move 1:1; larger ones (scrollbar drags) map by ratio. */
const SCALED_STEP_VIEWPORTS = 2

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
 *
 * Also the driver for horizontal lists, with `axis: "horizontal"`: the default
 * vertical `containerDriver` stays free of horizontal code.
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

  let scroller!: HTMLElement
  let events!: EventTarget
  // On the document, content after the list scrolls too: corrections clamp to
  // the DOM, while the "end" for `anchor: "end"` is the end of the list.
  let isRoot!: boolean
  function bind(next: HTMLElement): void {
    scroller = next
    if (next.style) {
      next.style.overflowAnchor = "none"
    }
    // The document's scrolling element scrolls the viewport: its scroll events
    // reach the window, which also reports viewport resizes.
    const doc = next.ownerDocument
    events = (next === doc?.scrollingElement && doc.defaultView) || next
    isRoot = events !== next
  }
  const target = options.scroller ?? "parent"
  const resolve = (): HTMLElement =>
    horizontal ? resolveHorizontalScroller(container, target) : resolveScroller(container, target)
  bind(resolve())

  // RTL scrollers count `scrollLeft` from 0 down to negative values; positions
  // here always grow from the inline start.
  let rtl = false
  // Everything here is in pixels of the list. With CSS `zoom`, client rects are
  // in other ones, and so is the scroller if it's the page.
  let zoom = 1
  let rectZoom = 1
  const unit = (): number => (isRoot ? zoom : 1)
  const readScroll = (): number =>
    (horizontal ? (rtl ? -scroller.scrollLeft : scroller.scrollLeft) : scroller.scrollTop) /
      unit() || 0
  const [exactScroll, scrolled, isRunning, ended, redo] = scrollState(readScroll, () => zoom)
  // Scaled, the logical position holds what the browser rounds off.
  const getScroll = (): number => (isScaled() ? readScroll() : exactScroll())
  // The driver's own corrections are instant: under CSS `scroll-behavior:
  // smooth`, a plain `scrollTop` write would animate, and the animation would
  // read as the user scrolling. `scrollToIndex` passes the caller's behavior.
  const setScroll = (px: number, behavior: ScrollBehavior = "instant"): void => {
    const to = (rtl ? -px : px) * unit()
    if (typeof scroller.scrollTo === "function") {
      scroller.scrollTo(horizontal ? { left: to, behavior } : { top: to, behavior })
    } else if (horizontal) scroller.scrollLeft = to
    else scroller.scrollTop = to
    if (scrolled(px, behavior, scroller)) {
      jumpPx = jumpMin = jumpMax = px
      jumpEnd = renderedMaxScroll()
    } else smoothTarget = null
  }

  /**
   * Whether a smooth jump is where it was sent, or where the browser ends it: it
   * stops early when the end of the scroller came closer on the way. In RTL,
   * Chromium and WebKit count from the other end of the content, and miss by what
   * that grew, or had grown a few frames before. Anywhere else, the reader
   * stopped it. Call whenever the content or the position can have changed.
   */
  function followJump(): boolean {
    if (!smoothTarget) return false
    const max = renderedMaxScroll()
    const grown = rtl ? Math.abs(max - jumpEnd) : 0
    jumpMin = Math.min(jumpMin, max, jumpPx - grown)
    jumpMax = Math.max(jumpMax, jumpPx + grown)
    // Chromium can end 1.3px off after a jump that replaced another, and Firefox
    // 2px before the end of a scroller with 10 million pixels.
    const short = jumpMin > max - 1 ? 3 : 2
    return readScroll() > jumpMin - short && readScroll() < jumpMax + 2
  }

  let start = 0
  let end = 0
  let lastDomTotal = Math.min(layout.total(), maxScrollSize)
  let lastLeading = 0
  let checkedTotal = 0
  let viewportSize = 0
  // The `scroll-padding` keeps rows clear of a sticky header or footer.
  let padStart = 0
  let padEnd = 0
  // The size of the list when it was last reported.
  let boxSize = ""
  let containerOffset = 0
  let lastScroll = getScroll()
  let direction = 0
  let pinnedToEnd = anchor === "end"
  // Where a smooth jump to the end of the list goes.
  let endJump = Number.NaN
  let pendingScroll: number | null = null
  let pendingBehavior: ScrollBehavior = "instant"
  let scrollTask = 0
  let pendingFlush = false
  let scrollOverride: number | null = null
  // Scaled mode keeps its own logical position instead of deriving it from the
  // DOM ratio on every read: small scroll steps move it 1:1, large jumps move
  // it by the mapped distance, the DOM edges snap to the list edges, and
  // programmatic scrolls set it exactly. `anchorDom` is the DOM content scroll
  // it was last synced at.
  let logicalPos = 0
  let anchorDom = Number.NaN
  // A smooth `scrollToIndex` in flight, until its `scrollend`: its row, and how
  // far from the start of that the viewport starts at the end. `toEnd` if it goes
  // to the end of a chat, which newer rows can move.
  let smoothTarget: {
    row: number
    align: NaosVirtualScrollAlign
    rest: number
    toEnd: boolean
  } | null = null
  // Where the browser goes, how far it could scroll when it started, and between
  // which positions it can end; see `followJump()`.
  let jumpPx = 0
  let jumpEnd = 0
  let jumpMin = 0
  let jumpMax = 0
  // Whether the last sync was scaled: when scaling ends without a length change
  // (a measured batch shrank the list), the DOM still sits at the scaled spot.
  let syncedScaled = false
  // The measurer's correction still waiting for a scroll to end, and how much
  // of it the position already includes: snapping to a list edge meanwhile
  // reads the edge of the new layout, so the flush must not count it again.
  let deferredJump = 0
  let includedJump = 0
  let destroyed = Boolean(signal?.aborted)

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

  /**
   * DOM pixels at each end of the scaled range that map 1:1, so the rows
   * around the viewport always fit between the DOM edges and the viewport.
   */
  function edgeZone(): number {
    return Math.min(viewportSize * SCALED_STEP_VIEWPORTS, maxDomScroll() / 4)
  }

  /** Maps between DOM and logical scroll positions: 1:1 in the edge zones, by ratio in between. */
  function mapScroll(pos: number, toLogical: boolean): number {
    if (!isScaled()) return toLogical ? Math.max(0, pos) : pos
    const domMax = maxDomScroll()
    const logicalMax = maxLogicalScroll()
    if (domMax <= 0 || logicalMax <= 0) return 0
    const zone = edgeZone()
    const fromMax = toLogical ? domMax : logicalMax
    const toMax = toLogical ? logicalMax : domMax
    const clamped = Math.max(0, Math.min(fromMax, pos))
    if (clamped <= zone) return clamped
    if (clamped >= fromMax - zone) return toMax - (fromMax - clamped)
    return zone + ((clamped - zone) / (fromMax - 2 * zone)) * (toMax - 2 * zone)
  }

  function domToLogical(domScrollPos: number): number {
    return mapScroll(domScrollPos, true)
  }

  function logicalToDom(logicalScrollPos: number): number {
    // Unscaled is 1:1, including offsets above the list or past its end;
    // callers clamp to the scroller's range.
    return mapScroll(logicalScrollPos, false)
  }

  function clampLogical(logical: number): number {
    return Math.max(0, Math.min(maxLogicalScroll(), logical))
  }

  /** Where a smooth jump goes, with the sizes that are known by now. */
  function jumpLogical({ row, rest }: NonNullable<typeof smoothTarget>): number {
    return clampLogical(layout.offset(row) + rest)
  }

  /**
   * Brings the logical position up to date with the DOM and returns it
   * unclamped: a layout change can lower the maximum, and the measurer
   * corrects from the position before that change.
   */
  function syncLogical(): number {
    // A hidden scroller is at 0 until it shows again.
    if (viewportSize <= 0) return logicalPos
    if (!isScaled()) {
      if (syncedScaled) {
        syncedScaled = false
        const raw = rawScroll()
        // How far the reader was past the scaled list's last scroll position.
        const past = raw - Math.max(0, maxScrollSize - viewportSize)
        if (past > 0) {
          // The list end is on screen, or above it: the DOM position stays, and
          // the correction makes up for what it is off by. Without one,
          // `keepRowsAtListEnd()` does.
          includedJump += raw - (logicalPos + past)
        } else if (raw >= 0 && pendingScroll !== Infinity && layout.length() > 0) {
          deferScroll(logicalPos + containerOffset, true)
          anchorDom = currentDomContentScroll()
          // Unclamped: a measured batch corrects from where the reader was.
          return logicalPos
        }
      }
      // Track the position so a switch to scaled mode continues from it.
      logicalPos = rawScroll()
      anchorDom = currentDomContentScroll()
      return logicalPos
    }
    // Entering scaled mode from above the list (a header): the scaled
    // position starts at the list start, like the clamped DOM position. From
    // a footer, the part past the list's DOM end moves to `overhang()`, which
    // adds it back.
    if (!syncedScaled) {
      logicalPos = Math.max(0, logicalPos - Math.max(0, rawScroll() - maxDomScroll()))
    }
    syncedScaled = true
    const dom = currentDomContentScroll()
    if (dom !== anchorDom) {
      const delta = dom - anchorDom
      if (!isRunning(true) && !followJump()) smoothTarget = null
      // Where a smooth jump ends. The end is closer when the viewport grew.
      const goal = Math.max(0, Math.min(maxDomScroll(), jumpPx - containerOffset))
      // Frames on the way there move by the same share of the rows that are left
      // as of the pixels, and land on the exact target (#377), also when rounding
      // puts the last frames on either side of it. Other steps don't lose it: when
      // a jump replaces another, browsers go on with the first one for a while.
      const share = Math.abs(dom - goal) < 1 ? 1 : delta / (goal - anchorDom)
      if (smoothTarget && share > 0 && share <= 1) {
        logicalPos += share * (jumpLogical(smoothTarget) - logicalPos)
        includedJump = deferredJump
      } else {
        const end = maxDomScroll() - 1
        if (dom <= 0) {
          logicalPos = 0
          includedJump = deferredJump
        } else if (dom >= end) {
          // A reader who was at the end already moves with it, by whatever the
          // new layout moved it. A smooth jump has only just got there.
          includedJump =
            deferredJump !== 0 && anchorDom >= end && !smoothTarget
              ? includedJump + maxLogicalScroll() - logicalPos
              : deferredJump
          logicalPos = maxLogicalScroll()
        } else if (Math.abs(delta) <= viewportSize * SCALED_STEP_VIEWPORTS) {
          // Keyboard, wheel and touch steps (#377).
          logicalPos = clampLogical(logicalPos + delta)
        } else {
          // Scrollbar drags move by the mapped distance, so any drift from
          // earlier 1:1 steps doesn't turn into a jump.
          if (Number.isNaN(delta)) {
            logicalPos = domToLogical(dom)
            includedJump = deferredJump
          } else {
            logicalPos = clampLogical(logicalPos + domToLogical(dom) - domToLogical(anchorDom))
          }
        }
      }
      anchorDom = dom
    }
    return logicalPos
  }

  /** Logical scroll offset; while unscaled, negative when the list starts below the viewport top. */
  function logicalScroll(): number {
    const logical = syncLogical()
    return isScaled() ? clampLogical(logical) : rawScroll()
  }

  const box = boxOf(container)
  /** A hidden list keeps its place, and must not scroll what's around it. */
  const isHidden = (): boolean => isHiddenList(container, box)

  /** Pins the scaled logical position to the list end and scrolls there after the render. */
  function scheduleEnd(afterFlush = false): void {
    if (isScaled()) anchorLogical(Infinity)
    scrollOverride = maxScroll()
    schedulePostRenderScroll(Infinity, afterFlush)
  }

  /** Scroller position relative to the list start: negative above it, past `maxDomScroll()` after it. */
  function rawScroll(): number {
    return (scrollOverride ?? getScroll()) - containerOffset
  }

  /**
   * How far `pos` lies outside `[0, max]`: negative before the list, positive
   * after it. While scaled, content outside the list (a header or footer on
   * the page) scrolls 1:1, so this part maps unchanged between DOM and logical
   * positions. Unscaled positions are 1:1 already.
   */
  function overhang(pos: number, max: number): number {
    return isScaled() ? Math.min(0, pos) + Math.max(0, pos - max) : 0
  }

  /**
   * Position of the viewport top in the list, for the measurer. Outside a
   * scaled list, positions continue 1:1 past its edges, so a correction made
   * while the reader is in a header or footer keeps them there instead of
   * moving them to the list's edge (#341).
   */
  function readerPosition(): number {
    return syncLogical() + overhang(rawScroll(), maxDomScroll())
  }

  /** Sets the position from `readerPosition()` and returns the matching scroller position. */
  function anchorReader(px: number): number {
    return anchorLogical(px) + overhang(px, maxLogicalScroll())
  }

  /**
   * After rows below the viewport top changed size, keeps the rows in place for
   * a reader who sees the list end with content after it. The measurer has
   * nothing to correct there, but a scaled list pins its last rows to its
   * capped DOM end, so they would move with it (#521).
   */
  function keepRowsAtListEnd(): void {
    if (!isScaled() && !syncedScaled) return
    // Before the change, which the next `syncRange()` picks up.
    const domEnd = lastDomTotal
    const position = readerPosition()
    // Read after it: scaling that just ended leaves its offset here.
    const px = position - includedJump
    const raw = rawScroll()
    if (
      raw < domEnd &&
      (raw > maxDomScroll() || px > maxLogicalScroll()) &&
      pendingScroll === null &&
      !smoothTarget
    ) {
      deferScroll(anchorReader(px), true)
    }
  }

  /** Whether the viewport top is inside the list, not in content before or after it. */
  function isInList(): boolean {
    const raw = rawScroll()
    // The space before row 0 belongs to a list that scrolls itself.
    return viewportSize > 0 && (raw >= 0 || scroller === container) && raw <= maxDomScroll() + 1
  }

  /** Scrolls to `next` once rendered, or drops a stale pending scroll when already there. */
  function deferScroll(next: number, afterFlush = false): void {
    if (Math.abs(next - getScroll()) > 1) {
      scrollOverride = next
      schedulePostRenderScroll(next, afterFlush)
    } else {
      dropPendingScroll()
      syncAnchorDom()
    }
  }

  /** Sets the logical position and returns the matching scroller position. */
  function anchorLogical(logical: number): number {
    smoothTarget = null
    logicalPos = isScaled() ? clampLogical(logical) : logical
    anchorDom = Math.max(0, logicalToDom(logicalPos))
    return logicalToDom(logicalPos) + containerOffset
  }

  /** Re-reads the DOM position a programmatic scroll landed on, so browser rounding can't move the logical position. */
  function syncAnchorDom(): void {
    const dom = currentDomContentScroll()
    if (Math.abs(dom - anchorDom) <= roundingOf(zoom)) anchorDom = dom
  }

  function currentDomContentScroll(): number {
    return Math.max(0, rawScroll())
  }

  function measureGeometry(sameViewport = false): void {
    if (!sameViewport) [zoom, rectZoom] = zoomOf(box)
    const rawSize = (horizontal ? scroller.clientWidth : scroller.clientHeight) / unit() || 0
    if (sameViewport) {
      viewportSize = rawSize
      return
    }
    const style = typeof getComputedStyle === "function" ? getComputedStyle(scroller) : undefined
    rtl = horizontal && style?.direction === "rtl"
    if (scroller === box && rawSize > 0 && style) {
      const overflow = horizontal ? style.overflowX : style.overflowY
      if (overflow === "visible" || overflow === "clip") {
        viewportSize = 0
        containerOffset = 0
        return
      }
    }
    viewportSize = rawSize
    ;[padStart, padEnd] = scrollPadding(
      isRoot ? scroller.ownerDocument.documentElement : scroller,
      viewportSize,
      horizontal ? "InlineStart" : "Top",
      horizontal ? "InlineEnd" : "Bottom",
    )
  }

  /** Where row 0 starts in the scroller. Content before it can change without a resize. */
  function measureOffset(): void {
    // A collapsed scroller keeps its scroll position, so it keeps the offset too.
    if (viewportSize <= 0 || isHidden()) return
    const prev = containerOffset
    containerOffset = listStart(scroller === box)
    // A scroll that waits for the render goes to a place in the list.
    if (pendingScroll !== null) pendingScroll += containerOffset - prev
    if (scrollOverride !== null) scrollOverride += containerOffset - prev
  }

  /** Re-reads the container offset; returns whether it changed. */
  function refreshOffset(): boolean {
    // Nothing before the rows changes in a list that scrolls itself.
    if (scroller === container) return false
    const prev = containerOffset
    measureOffset()
    if (containerOffset === prev) return false
    updatePinEnd(getScroll())
    return true
  }

  function updatePinEnd(pos: number): void {
    // First, as it follows the jump on every scroll.
    const running = isRunning()
    if (anchor !== "end" || viewportSize <= 0 || pendingScroll === Infinity || isHidden()) return
    // A jump stops early when the end came closer on its way: the viewport grew,
    // or rows are smaller than their estimate.
    endJump = Math.min(endJump, renderedMaxScroll())
    const arrived = pos > endJump - 1
    if (running && !arrived) return
    const atEnd = isAtEnd(pos)
    // Readers leave the end by scrolling up, or on the document also by scrolling
    // on. New rows only move it away.
    const isBehind = pinnedToEnd && pos >= lastScroll && (!isRoot || pos < maxScroll())
    pinnedToEnd = arrived || atEnd || isBehind
    // Rows can have moved the end while a smooth jump was on its way there. In a
    // scaled list only the rows move. Chromium skips the `scrollend` of the jump
    // when it is told to scroll to where it is.
    if (pinnedToEnd && (running || !atEnd)) scheduleEnd()
    else if (arrived && isScaled()) anchorLogical(Infinity)
    endJump = Number.NaN
  }

  function computeWindowLeading(winStart: number, winEnd: number): number {
    const count = layout.length()
    if (count === 0) return 0
    if (!isScaled()) {
      return winStart < count ? layout.offset(winStart) : layout.total()
    }
    const domScroll = currentDomContentScroll()
    const startOffset = winStart < count ? layout.offset(winStart) : layout.total()
    const endOffset = winEnd < count ? layout.offset(winEnd) : layout.total()
    const renderedSize = Math.max(0, endOffset - startOffset)
    const rawLeading = domScroll - (logicalScroll() - startOffset)
    return Math.max(0, Math.min(Math.max(0, domTotal() - renderedSize), rawLeading))
  }

  function computeRange(): readonly [number, number] {
    const count = layout.length()
    if (count === 0) return [0, 0]
    if (isVirtualOff(container, scroller)) return [0, count]
    if (viewportSize <= 0) {
      const limit = Math.min(count, Math.max(1, baseOverscan * 2))
      return anchor === "end" ? [count - limit, count] : [0, limit]
    }

    const logical = Math.max(0, logicalScroll())
    const [visStart, visEnd] = layout.range(logical, logical + viewportSize)

    const sampleSize = layout.size(visStart < count ? visStart : count - 1) || 1
    const aheadCount = Math.max(baseOverscan, Math.ceil(viewportSize / 3 / sampleSize))
    const before = direction < 0 ? aheadCount : baseOverscan
    const after = direction < 0 ? baseOverscan : aheadCount

    let start = Math.max(0, visStart - before)
    let end = Math.min(count, visEnd + after)
    if (isScaled()) {
      // Scaled, the DOM only has room for the overscan rows that fit between
      // its edges and the viewport; rows that don't would push the others off.
      const dom = currentDomContentScroll()
      const firstFit = logical - dom
      let fitStart = layout.findIndex(firstFit)
      if (layout.offset(fitStart) < firstFit) fitStart += 1
      start = Math.max(start, Math.min(visStart, fitStart))
      const lastFit = firstFit + domTotal()
      const fitEnd = lastFit >= layout.total() ? count : layout.findIndex(lastFit)
      end = Math.min(end, Math.max(visEnd, fitEnd))
    }
    return [start, end]
  }

  function syncRange(notify: boolean, checkMetrics = false, fromScroll = false): void {
    const prevLogicalPos = logicalPos
    const prevAnchorDom = anchorDom
    const prevSyncedScaled = syncedScaled
    const prevIncludedJump = includedJump
    let [nextStart, nextEnd] = computeRange()
    const nextDomTotal = domTotal()
    let nextLeading = computeWindowLeading(nextStart, nextEnd)
    const shouldCheckMetrics = checkMetrics || isScaled()
    const sameRange = nextStart === start && nextEnd === end
    if (
      sameRange &&
      (!shouldCheckMetrics ||
        (nextDomTotal === lastDomTotal && Math.abs(nextLeading - lastLeading) <= 0.5))
    ) {
      return
    }
    if (fromScroll && !sameRange && refreshOffset()) {
      logicalPos = prevLogicalPos
      anchorDom = prevAnchorDom
      syncedScaled = prevSyncedScaled
      includedJump = prevIncludedJump
      ;[nextStart, nextEnd] = computeRange()
      nextLeading = computeWindowLeading(nextStart, nextEnd)
      if (
        nextStart === start &&
        nextEnd === end &&
        (!shouldCheckMetrics ||
          (nextDomTotal === lastDomTotal && Math.abs(nextLeading - lastLeading) <= 0.5))
      ) {
        return
      }
    }
    start = nextStart
    end = nextEnd
    lastDomTotal = nextDomTotal
    lastLeading = nextLeading
    if (notify && !destroyed) onRange()
  }

  /** Where the list ends, with the `scroll-padding` as far as there is content after the list. */
  function maxScroll(includeDom = false): number {
    const layoutMax = domTotal() + containerOffset - viewportSize
    const domMax =
      ((horizontal ? scroller.scrollWidth : scroller.scrollHeight) / unit() || 0) - viewportSize
    return Math.max(0, layoutMax, includeDom ? domMax : Math.min(domMax, layoutMax + padEnd))
  }

  /**
   * Whether `pos`, or where a jump to `row` goes, is within the pin threshold of
   * the list end (on the document, from either side).
   */
  function isAtEnd(pos: number, row = -1): boolean {
    // Rows smaller than their estimate end the DOM before the layout. A jump
    // renders other rows first, and can go on from the end of the list.
    const domEnd = renderedMaxScroll()
    const toRow =
      row >= 0 && (isRoot || goesOn(layout, row, domEnd - pos, viewportSize - padStart - padEnd))
    const end = toRow ? maxScroll() : Math.min(maxScroll(!isRoot), domEnd)
    return (
      anchor === "end" &&
      pos >= end - PIN_END_THRESHOLD_PX &&
      (!isRoot || pos <= end + PIN_END_THRESHOLD_PX)
    )
  }

  /**
   * The furthest the rendered DOM scrolls now (`Infinity` when the scroller
   * can't tell). Firefox reports the scroll of a growing viewport before its new
   * size.
   */
  function renderedMaxScroll(): number {
    const [size, viewport] = horizontal
      ? [scroller.scrollWidth, scroller.clientWidth]
      : [scroller.scrollHeight, scroller.clientHeight]
    return Math.max(0, (size ?? Infinity) - viewport) / unit()
  }

  function applyPendingScroll(): void {
    // Content before the list can change in the same render.
    if (scroller !== container) measureOffset()
    const target = pendingScroll
    pendingScroll = null
    scrollOverride = null
    if (destroyed || target === null || isHidden()) return
    const clamped =
      target === Infinity ? maxScroll(!isRoot) : Math.max(0, Math.min(maxScroll(true), target))
    const from = getScroll()
    // Without a `scrollend`, WebKit's smooth jump may be in its last frame. It
    // never fires one when it is stopped there.
    if (Math.abs(clamped - from) >= 1 || !isRunning(true)) setScroll(clamped, pendingBehavior)
    const animated = pendingBehavior !== "instant"
    lastScroll = getScroll()
    // An animation that can't move fires no scroll events to end its target.
    if (animated && Math.abs(Math.min(clamped, renderedMaxScroll()) - from) <= 1) {
      smoothTarget = null
    }
    syncAnchorDom()
    measurer?.onScroll(true)
    // Rows too far away until now didn't show their spacing, and it can have
    // changed in the same render.
    syncSpacing()
    // Landing short of the target (the list shrank) may not move the DOM, so
    // no scroll event would refresh a range computed for the target. The end is
    // no such target: in a list that was just hidden, it would render forever.
    if (clamped !== target && target < Infinity) syncRange(true, true)
  }

  function schedulePostRenderScroll(
    targetPos: number,
    afterFlush = false,
    behavior: ScrollBehavior = "instant",
  ): void {
    const next = targetPos === Infinity ? Infinity : Math.max(0, targetPos)
    // A replaced scroll still needed its own render flush.
    const flush = afterFlush || (pendingScroll !== null && pendingFlush)
    pendingScroll = next
    pendingBehavior = behavior
    pendingFlush = flush
    // Each call queues its own task after whatever render it follows; an
    // earlier or dropped scroll's task must not apply this one before then.
    const task = ++scrollTask
    const run = (): void => {
      if (task === scrollTask) applyPendingScroll()
    }
    queueMicrotask(flush ? () => queueMicrotask(run) : run)
  }

  /** Cancels a scroll still waiting for the render, including its queued task. */
  function dropPendingScroll(): void {
    pendingScroll = null
    scrollOverride = null
    scrollTask += 1
  }

  function targetLogicalOffsetForIndex(
    index: number,
    align: NaosVirtualScrollAlign,
  ): number | null {
    const itemStart = layout.offset(index)
    const itemSize = layout.size(index)
    const itemEnd = itemStart + itemSize
    // A reader in a header or footer outside a scaled list doesn't see its edge rows.
    const currentLogical = logicalScroll() + overhang(rawScroll(), maxDomScroll())
    const toStart = itemStart - padStart
    const toEnd = itemEnd - viewportSize + padEnd

    let target = toStart
    if (align === "end") target = toEnd
    else if (align === "center") target = (toStart + toEnd) / 2
    else if (align === "nearest") {
      // A row that doesn't fit shows from the side it comes from, as in `scrollIntoView()`.
      target = Math.max(
        Math.min(toStart, toEnd),
        Math.min(Math.max(toStart, toEnd), currentLogical),
      )
      if (target === currentLogical) return null
    }

    // Unscaled, the target may lie above the list or past its end; `targetScroll`
    // clamps it to the scroller. Scaled, only the `scroll-padding` reaches there.
    return !isScaled()
      ? target
      : Math.max(
          -Math.min(padStart, containerOffset),
          Math.min(maxLogicalScroll() + maxScroll() - maxDomScroll() - containerOffset, target),
        )
  }

  /** Scroller position for a logical target, clamped to what the scroller can reach. */
  function targetScroll(targetLogical: number): number {
    const px = logicalToDom(targetLogical) + overhang(targetLogical, maxLogicalScroll())
    return Math.max(0, Math.min(maxScroll(isRoot), px + containerOffset))
  }

  /** Where an element is in the scrolled content; see `trackSpacing()`. */
  function measure(element: Element) {
    const rect = element.getBoundingClientRect()
    const view = isRoot ? undefined : scroller.getBoundingClientRect()
    // From the scroller's padding edge (borders and a leading scrollbar aren't
    // scrolled content), on the inline-start side, which is the right in RTL.
    const left = view ? view.left / rectZoom + (scroller.clientLeft || 0) : 0
    const right = view
      ? view.right / rectZoom -
        Math.max(
          0,
          (scroller.offsetWidth || 0) - (scroller.clientWidth || 0) - (scroller.clientLeft || 0),
        )
      : scroller.clientWidth / unit()
    const top = view ? view.top / rectZoom + (scroller.clientTop || 0) : 0
    const start = !horizontal
      ? rect.top / rectZoom - top
      : rtl
        ? right - rect.right / rectZoom
        : rect.left / rectZoom - left
    const { offsetWidth, offsetHeight } = element as HTMLElement
    return [
      start + readScroll(),
      Math.abs(start) < EXACT_PX && (horizontal ? rect.width : rect.height) / rectZoom,
      horizontal ? offsetWidth : offsetHeight,
    ] as const
  }

  const hooks = {
    horizontal,
    isHidden,
    isRunning,
    getScrollOffset: readerPosition,
    getMaxScrollOffset: () => (isScaled() ? Infinity : renderedMaxScroll() - containerOffset),
    setScrollOffset(px: number, correction?: number) {
      const position = correction ? px - includedJump : px
      deferredJump = includedJump = 0
      if (hooks.isPinnedToEnd()) {
        scheduleEnd(true)
        return
      }
      const next = Math.max(0, Math.min(maxScroll(true), anchorReader(position)))
      setScroll(next)
      if (Math.abs(getScroll() - next) > 1) {
        scrollOverride = next
        schedulePostRenderScroll(next, true)
      } else {
        // Landed: a scroll still queued from before this correction is stale.
        dropPendingScroll()
        lastScroll = getScroll() || next
        syncAnchorDom()
      }
    },
    getViewportSize: () => viewportSize,
    isPinnedToEnd() {
      // The scroll that brought the list to its end can still be unreported.
      if (!pinnedToEnd) updatePinEnd(getScroll())
      return pinnedToEnd
    },
    // The reachable destination, so a finished smooth scroll matches it.
    // Scaled targets are already clamped, and scrolls land on them exactly.
    targetOffsetForIndex(index: number, align: NaosVirtualScrollAlign) {
      const target = targetLogicalOffsetForIndex(index, align)
      if (target === null) return null
      return isScaled() ? target : targetScroll(target) - containerOffset
    },
    // Moves outside the window can change spacers without moving the window.
    onLayoutChanged(jump = 0) {
      // Rows that just rendered can have moved the end until now.
      followJump()
      deferredJump = jump
      if (jump === 0) {
        keepRowsAtListEnd()
        includedJump = 0
      }
      lastLeading = NaN
      syncRange(true, true)
    },
  }
  const [spacing, listStart, syncSpacing] = trackSpacing(
    container,
    box,
    layout,
    hooks,
    measure,
    measureOffset,
    horizontal ? syncHorizontalSpacer : syncSpacer,
  )
  const measurer = layout.bindMeasurer?.(events, {
    ...hooks,
    isRunning() {
      // Without a `scrollend`, this call is what notices the end of a scroll.
      if (followJump()) handleScrollEnd()
      return isRunning()
    },
  })

  function handleScroll(): void {
    if (destroyed) return
    // In RTL, Chromium counts from the other end here, too; see `followJump()`.
    redo(setScroll, rtl ? renderedMaxScroll() - jumpEnd : 0)
    scrollOverride = null
    const current = getScroll()
    followJump()
    if (current !== lastScroll) direction = current > lastScroll ? 1 : -1
    updatePinEnd(current)
    lastScroll = current
    measurer?.onScroll()
    syncRange(true, false, true)
  }

  /**
   * Once a scroll settles, refreshes the cached container offset and moves the
   * scaled DOM position back onto the ratio for the logical position, so the
   * scrollbar thumb matches and 1:1 steps have room in both directions. Rows
   * follow, so nothing moves on screen. A smooth jump goes on to its row from
   * where the browser ended it: that can have moved on the way.
   */
  function handleScrollEnd(): void {
    if (destroyed) return
    const jump = followJump() && smoothTarget
    if (jump && Math.abs(getScroll() - jumpPx) >= 1) setScroll(jumpPx)
    if (!ended()) return
    smoothTarget = null
    updatePinEnd(getScroll())
    // A jump to the end of a chat ends at its newest row.
    if (jump && jump.toEnd && !pinnedToEnd) {
      pinnedToEnd = true
      scheduleEnd()
    }
    measurer?.onScrollEnd()
    if (jump && !pinnedToEnd) {
      scrollToIndex(jump.row, { align: jump.align, behavior: "instant" }, true)
    }
    lastScroll = getScroll()
    // Nothing reports a new `zoom`. A transform can have hidden it, too.
    if (rectZoom !== zoomOf(box)[1]) handleResize()
    // What the ResizeObserver still has to report isn't painted either.
    syncSpacing(sizeOf(box) === boxSize ? start : undefined)
    const offsetChanged = refreshOffset()
    if (!isScaled() || scrollOverride !== null) {
      if (offsetChanged) syncRange(true)
      return
    }
    // Leave positions outside the list alone (a footer on the document), and
    // the edges, where DOM and logical position already match.
    const raw = getScroll() - containerOffset
    if (raw <= 0 || raw >= maxDomScroll() - 1) {
      if (offsetChanged) syncRange(true, true)
      return
    }
    const logical = logicalScroll()
    if (Math.abs(logicalToDom(logical) - currentDomContentScroll()) <= 1) {
      if (offsetChanged) syncRange(true, true)
      return
    }
    setScroll(anchorLogical(logical))
    lastScroll = getScroll()
    syncAnchorDom()
    syncRange(true, true)
  }

  let resizeObserver: ResizeObserver | undefined

  function destroy(): void {
    if (destroyed) return
    destroyed = true
    dropPendingScroll()
    listen(false)
    resizeObserver?.disconnect()
    resizeObserver = undefined
    measurer?.destroy()
    signal?.removeEventListener("abort", destroy)
  }

  measureGeometry()
  measureOffset()
  syncRange(false)

  function listen(add: boolean): void {
    const method = add ? "addEventListener" : "removeEventListener"
    events[method]("scroll", handleScroll)
    events[method]("scrollend", handleScrollEnd)
    events[method]("resize", handleResize)
  }

  /**
   * Re-resolves the scroller and measures it: an unsized `overflow: auto`
   * ancestor stops counting once it grows with its rows (#341). Scrollers it
   * leaves stay observed, so it comes back when one starts to overflow.
   */
  function followScroller(sameViewport: boolean): void {
    const next = resolve()
    if (next === scroller) {
      measureGeometry(sameViewport)
      return
    }
    listen(false)
    bind(next)
    listen(true)
    resizeObserver?.observe(next)
    // Scrolls queued for the old scroller don't apply here, except to the list
    // end; re-read the scaled position from the new one.
    const toEnd = pendingScroll === Infinity
    dropPendingScroll()
    smoothTarget = null
    anchorDom = Number.NaN
    containerOffset = 0
    measureGeometry()
    measureOffset()
    if (toEnd) scheduleEnd()
  }

  /**
   * Rows can spill out of a list with its own height and make an ancestor
   * scroll without resizing any element, so no ResizeObserver fires (#521).
   */
  function followSpilledRows(): void {
    if (container.scrollHeight > container.clientHeight) handleResize()
  }

  function handleResize(entries?: ResizeObserverEntry[] | Event): void {
    if (destroyed) return
    boxSize = sizeOf(box)
    // New rows resize the list while the reader scrolls, and with it the page.
    const sameViewport =
      scroller !== box && Array.isArray(entries) && entries.every((e) => isRoot || e.target === box)
    if (
      sameViewport &&
      !isRoot &&
      // A list that shows again goes back to its end.
      !pinnedToEnd &&
      (horizontal
        ? scroller.scrollWidth > scroller.clientWidth
        : scroller.scrollHeight > scroller.clientHeight)
    ) {
      return syncSpacing()
    }
    const wasVisible = viewportSize
    followScroller(sameViewport)
    syncSpacing()
    measureOffset()
    if (pinnedToEnd && viewportSize > 0 && !isHidden()) {
      // A reader who scrolled up just now stays. A taller viewport moves the end
      // up, and so do rows smaller than their estimate.
      const pos = getScroll()
      const end = Math.min(maxScroll(), renderedMaxScroll())
      if (wasVisible && pos < lastScroll && pos < end - PIN_END_THRESHOLD_PX) {
        pinnedToEnd = false
      } else scheduleEnd(true)
    }
    syncRange(true, Boolean(measurer))
  }

  if (!destroyed) {
    listen(true)
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(handleResize)
      resizeObserver.observe(scroller)
      // The list's own size decides whether an ancestor counts as unsized.
      resizeObserver.observe(box)
    }
    signal?.addEventListener("abort", destroy, { once: true })
  }

  function anchorRange(): readonly [number, number] | undefined {
    const top = readerPosition()
    if (
      viewportSize > 0 &&
      !isRunning() &&
      (anchor === "end" ? !pinnedToEnd && top > -viewportSize : top >= 1) &&
      // Nobody reads a hidden list.
      !isHidden()
    ) {
      // From the first row with a pixel below a sticky header.
      return layout.range(top + padStart + 1, top + viewportSize)
    }
    return undefined
  }

  function setLength(count: number, shift = 0, at?: number): void {
    // Read before the length changes the scale ratio.
    const held = shift !== 0 && anchorRange()
    const wasScaled = isScaled()
    const logical = syncLogical()
    const jump = isRunning() ? smoothTarget : null
    // How far a footer reader is past the list's DOM end.
    const past = overhang(rawScroll(), maxDomScroll())
    const prevCount = layout.length()
    const inList = isInList()
    const delta = layout.setLength(count, shift, at)
    const resized = layout.total() !== checkedTotal
    checkedTotal = layout.total()
    queueMicrotask(() => {
      if (destroyed) return
      if (resized && !horizontal && target === "parent") followSpilledRows()
      // A scroll that waits goes to a row that isn't painted yet.
      syncSpacing(scrollOverride === null ? start : undefined, true)
    })
    if (layout.length() === 0) {
      // Corrections queued for the old rows would otherwise land on whatever
      // fills the list next. A shift below still applies to the removal.
      dropPendingScroll()
      smoothTarget = null
    }
    if (held) {
      // Past the list's end, positions continue 1:1, like a measured
      // correction's: a footer reader moves only with the list's DOM end.
      const px = Math.max(0, logical + past + delta)
      const next = anchorReader(px)
      // The position is already in the new mode.
      syncedScaled = isScaled()
      scrollOverride = next
      schedulePostRenderScroll(next)
    } else if (pinnedToEnd && count > 0 && viewportSize > 0) {
      scheduleEnd()
    } else if ((wasScaled || isScaled()) && layout.length() !== prevCount && inList) {
      // The ratio changed: keep the same logical position under the viewport
      // and move the DOM onto the new ratio for it (#375). A smooth jump keeps
      // the target it already has. When scaling starts or ends, that target is
      // somewhere else, so the jump turns there.
      if (layout.length() > 0 && !jump) deferScroll(anchorLogical(clampLogical(logical)))
      else if (jump && wasScaled !== isScaled()) {
        scrollToIndex(jump.row, { align: jump.align, behavior: "smooth" })
      }
    } else if (!inList) {
      // A reader in a header or footer stays put; re-read the position at the
      // new list edge on the next sync.
      anchorDom = Number.NaN
    }
    // This call handled a switch out of scaling itself.
    if (!isScaled()) syncedScaled = false
    syncRange(false, Boolean(measurer))
  }

  function scrollToIndex(
    index: number,
    scrollOptions?: NaosVirtualScrollToOptions,
    there?: boolean,
  ): void {
    const count = layout.length()
    if (count === 0) return
    const clamped = Math.max(0, Math.min(count - 1, Math.floor(index)))
    const align = scrollOptions?.align ?? "nearest"
    // Content before the list can change without a scroll or resize event.
    measureGeometry()
    const offsetChanged = refreshOffset()
    syncSpacing(start, true)
    const targetLogical = targetLogicalOffsetForIndex(clamped, align)
    // The row shows already, but the viewport can have changed.
    if (targetLogical === null) return syncRange(true, true)
    if (pendingScroll !== null) {
      // This request wins over a correction still waiting for the render. The
      // DOM never got there, so the logical position stays where it was.
      dropPendingScroll()
      anchorDom = currentDomContentScroll()
    }
    const next = targetScroll(targetLogical)

    const requested = scrollOptions?.behavior ?? "auto"
    // Reduced motion jumps: "auto" would still animate under CSS
    // `scroll-behavior: smooth`.
    const behavior: ScrollBehavior =
      requested === "smooth" && prefersReducedMotion() ? "instant" : requested
    const smooth = isSmooth(behavior, scroller) && Math.abs(next - getScroll()) > 1
    const toEnd = isAtEnd(next, clamped)
    pinnedToEnd = toEnd && !smooth
    endJump = toEnd && smooth ? next : Number.NaN

    // Land on the exact logical target, not on the rounded DOM position
    // mapped back through the ratio (#377).
    if (smooth) {
      const itemStart = layout.offset(clamped)
      smoothTarget = {
        row: clamped,
        // At the end, `"nearest"` would leave the row alone wherever it shows.
        align:
          align !== "nearest" ? align : targetLogical === itemStart - padStart ? "start" : "end",
        rest: targetLogical - itemStart,
        toEnd,
      }
    } else if (isScaled()) {
      anchorLogical(targetLogical)
    }
    if (smooth && behavior === "auto" && next > renderedMaxScroll() + 1) {
      // CSS smooth would animate toward a target the rows don't reach yet and
      // stop short: start it once they render.
      schedulePostRenderScroll(next, false, behavior)
    } else if (!there || Math.abs(next - getScroll()) >= 1) {
      setScroll(next, behavior)
    }

    if (!smooth) {
      const applied = getScroll()
      if (Math.abs(applied - next) > 1) {
        // Retried after the render with the caller's behavior.
        scrollOverride = next
        schedulePostRenderScroll(next, false, behavior)
      } else {
        syncAnchorDom()
      }
      lastScroll = applied
    }
    measurer?.onScrollTo(clamped, align, smooth)
    if (!smooth || offsetChanged) syncRange(true, true)
  }

  function segments(persistedIndices?: readonly number[]): NaosVirtualSegment[] {
    if (!isScaled()) {
      return computeVirtualSegments(layout, start, end, persistedIndices, spacing)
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

    const [head, joint, tail] = spacing
    const windowSize = layout.offset(end - 1) + layout.size(end - 1) - layout.offset(start)
    // Rows pinned outside the window stack up at the ends of the DOM range.
    const gap = count > 1 ? layout.offset(1) - layout.size(0) : 0
    const stackSize = (indices: number[]): number =>
      indices.reduce((sum, idx) => sum + layout.size(idx) + gap, -gap)

    // From the last sync, like `start` and `end`: a list that empties its
    // container before rendering has already lost its scroll position here.
    const before = beforePinned.length > 0 ? stackSize(beforePinned) : 0
    const leadingSpacer = start
      ? Math.max(0, lastLeading - (beforePinned.length > 0 ? before + joint : head))
      : 0
    const windowStart = leadingSpacer > 0 ? lastLeading : beforePinned.length > 0 ? before + gap : 0
    const trailingSpacer = Math.max(
      0,
      domTotal() -
        windowStart -
        windowSize -
        (afterPinned.length > 0 ? stackSize(afterPinned) + joint : tail),
    )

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
    get scroller() {
      return scroller
    },
    setLength,
    anchorRange,
    segments,
    observeRow: (element: Element, index: number) => measurer?.observe(element, index),
    unobserveRow: (element: Element) => measurer?.unobserve(element),
    scrollToIndex,
    measure: handleResize,
    destroy,
  }
}
