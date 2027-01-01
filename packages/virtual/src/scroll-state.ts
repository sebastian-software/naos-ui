import type { NaosVirtualLayout } from "./types.js"

/** Whether the browser animates a scroll: "auto" does under CSS `scroll-behavior: smooth`. */
export function isSmooth(behavior: ScrollBehavior, element: Element): boolean {
  return (
    behavior === "smooth" ||
    (behavior === "auto" && globalThis.getComputedStyle?.(element).scrollBehavior === "smooth")
  )
}

/** Without a `scrollend` (Safari before 26.2), a scroll that stands still for this long has ended. */
const STANDSTILL_MS = 1000

/**
 * Three things about a scroll position that the browser doesn't tell: what it
 * rounded off when the driver scrolled there, whether a smooth scroll is still on
 * its way, and whether it undid an instant one.
 */
type ScrollState = [
  /** The current position, including the part that was rounded off. */
  getPosition: () => number,
  /** Call after every `scrollTo()` on `element`. Returns whether it animates. */
  scrolled: (px: number, behavior: ScrollBehavior, element: Element) => boolean,
  /**
   * Whether a smooth scroll is running. Any other scroll would stop it halfway.
   * It ends at its target, when the user scrolls away from it, or when it
   * stands still. One that replaces another can go on in the direction of that
   * one at first, also past its target: Firefox keeps the speed, and WebKit
   * paints some late frames. With `untilEnd`, it runs until its `scrollend`.
   */
  isRunning: (untilEnd?: boolean) => boolean,
  /**
   * Call on `scrollend`: the user may have stopped a smooth scroll. Returns
   * whether none is running now. The event of the scroll before it can arrive
   * late, even after the smooth scroll started to move (WebKit on Linux).
   */
  ended: () => boolean,
  /**
   * Call on `scroll`. On a busy page, Chromium can undo an instant scroll that
   * stopped a smooth one in its last frames: shortly after, the position is the
   * target of the smooth one. This scrolls again then, but only once: the next
   * time, it is somebody else who wants to be there.
   */
  redo: (scrollTo: (px: number) => void) => void,
]

/**
 * How far browsers round scroll positions, in pixels of the list. With CSS `zoom`,
 * WebKit does it twice: to pixels of the page, and when it reports the position to
 * those of the scroller.
 */
export const roundingOf = (zoom: number): number => (zoom === 1 ? 1 : 1 + 1 / zoom)

export function scrollState(
  read: () => number,
  /** The furthest position there is at the moment. Only read when a scroll moves back. */
  max: () => number,
  zoom: () => number,
): ScrollState {
  let exact = 0
  let landed = 0
  let from = 0
  let endedAt = 0
  let target = NaN
  // What was left to the target where it came closest.
  let rest = 0
  let movedAt = 0
  // Which way the scroll that it replaced went, until it turns around.
  let momentum = 0
  // Where the smooth scroll went that an instant one stopped, until when the
  // browser can go back there, and where the instant one went.
  let stopped = NaN
  let stoppedUntil = 0
  let instead = 0

  const isRunning = (untilEnd?: boolean): boolean => {
    const px = read()
    const left = target - px
    const further = Math.abs(left) - Math.abs(rest)
    const onward = (rest - left) * momentum
    if (onward < 0) momentum = 0
    // Rows smaller than their estimate move the end of the scroller up, and the
    // position with it. That isn't the reader.
    const isPushed = further > 0 && left > 0 && px > max() - 1
    if (further < 0 || onward > 0 || isPushed) {
      rest = left
      movedAt = Date.now()
    } else if (further > roundingOf(zoom()) || Date.now() > movedAt + STANDSTILL_MS) target = NaN
    const arrived = Math.abs(target - px) < roundingOf(zoom())
    if (arrived) {
      exact = target
      landed = px
    }
    return target === target && (untilEnd || !arrived)
  }

  return [
    () => {
      const px = read()
      return px === landed ? exact : (exact = landed = px)
    },
    (px, behavior, element) => {
      const smooth = isSmooth(behavior, element)
      if (smooth) stopped = NaN
      else if (target === target) {
        stopped = target
        stoppedUntil = movedAt + STANDSTILL_MS
      }
      instead = px
      momentum = isRunning() ? momentum || rest : 0
      exact = landed = from = read()
      rest = px - from
      movedAt = Date.now()
      target = NaN
      if (Math.abs(rest) < roundingOf(zoom())) exact = px
      else if (smooth) target = px
      return smooth
    },
    isRunning,
    () => {
      const px = read()
      // When it didn't start where the last scroll ended, that one still has to end.
      const done = !isRunning() || (px !== from && from === endedAt)
      if (done) target = NaN
      endedAt = done ? px : from
      return done
    },
    (scrollTo) => {
      const px = read()
      if (stopped !== stopped || px === from) return
      const isUndone = Date.now() < stoppedUntil && Math.abs(px - stopped) < roundingOf(zoom())
      // Anywhere else, the reader scrolled, and can come past it.
      stopped = NaN
      if (isUndone) scrollTo(instead)
    },
  ]
}

/**
 * The `scroll-padding` of a scrollport in pixels. Jumps keep rows clear of it, as
 * `scrollIntoView()` does, because a sticky header or footer covers that part.
 * It can be `auto`, a length, a percentage of `size`, or the sum of both. Padding
 * that leaves no room for rows doesn't count: browsers disagree on what it does.
 */
export function scrollPadding(
  element: Element,
  size: number,
  start: "Top" | "InlineStart" = "Top",
  end: "Bottom" | "InlineEnd" = "Bottom",
): [start: number, end: number] {
  const style = globalThis.getComputedStyle?.(element)
  const toPx = (padding = ""): number => {
    let px = 0
    // Browsers write `calc(10% - 20px)`, but `calc(-10% + 20px)`.
    for (const [, sign, value, percent] of padding.matchAll(/(-?) ?([\d.]+)(%?)/g)) {
      px += +(sign! + value) * (percent ? size / 100 : 1)
    }
    return Math.max(0, px)
  }
  const before = toPx(style?.[`scrollPadding${start}`])
  const after = toPx(style?.[`scrollPadding${end}`])
  return before + after < size ? [before, after] : [0, 0]
}

/**
 * Whether a jump to a row at the end of the list goes on to the end of the
 * scroller, `rest` pixels further. It does after a margin or a short footer, so
 * a chat stays at its end, but the row has to stay in view: all of it, or half
 * a viewport of one that doesn't fit.
 */
export function goesOn(
  layout: NaosVirtualLayout,
  row: number,
  rest: number,
  viewportSize: number,
): boolean {
  const size = layout.total() - layout.offset(row)
  return rest <= (size > viewportSize ? viewportSize / 2 : viewportSize - size)
}
