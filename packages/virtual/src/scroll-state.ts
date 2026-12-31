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
 * Two things about a scroll position that the browser doesn't tell: what it
 * rounded off when the driver scrolled there, and whether a smooth scroll is
 * still on its way.
 */
type ScrollState = [
  /** The current position, including the part that was rounded off. */
  getPosition: () => number,
  /** Call after every `scrollTo()` on `element`. Returns whether it animates. */
  scrolled: (px: number, behavior: ScrollBehavior, element: Element) => boolean,
  /**
   * Whether a smooth scroll is running. Any other scroll would stop it halfway.
   * It ends at its target, when the user scrolls away from it, or when it
   * stands still.
   */
  isRunning: () => boolean,
  /** Call on `scrollend`: the user may have stopped a smooth scroll. */
  ended: () => void,
]

export function scrollState(read: () => number): ScrollState {
  let exact = 0
  let landed = 0
  let target = NaN
  let distance = 0
  let movedAt = 0

  const ended = (): void => {
    target = NaN
  }
  return [
    () => {
      const px = read()
      return px === landed ? exact : (exact = landed = px)
    },
    (px, behavior, element) => {
      const smooth = isSmooth(behavior, element)
      target = smooth ? px : NaN
      distance = Infinity
      landed = read()
      exact = Math.abs(landed - px) < 1 ? px : landed
      return smooth
    },
    () => {
      const left = Math.abs(target - read())
      if (left < distance) {
        distance = left
        movedAt = Date.now()
      }
      if (left < 1 || left > distance + 1 || Date.now() > movedAt + STANDSTILL_MS) ended()
      return target === target
    },
    ended,
  ]
}
