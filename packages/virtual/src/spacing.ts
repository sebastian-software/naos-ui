import type { NaosVirtualLayout, NaosVirtualMeasureHooks } from "./types.js"

/** What CSS fills of a spacer's place: at the start of the list, between two runs of rows, and at the end. */
export type NaosVirtualSpacing = [head: number, joint: number, tail: number]

/**
 * Where an element starts in the scrolled content, its size there, and the size
 * it has without transforms. There is no size far from the viewport, where
 * browsers round positions.
 */
type Box = readonly [start: number, size: number | false, layoutSize: number]

/** Within this distance, browsers round to less than 0.01px. */
export const EXACT_PX = 1e5

const isSpacer = (element: Element): boolean => element.hasAttribute("data-naos-virtual-spacer")

/**
 * Finds the spacing CSS puts between rows (margins, `gap`, `border-spacing`) by
 * reading where the rendered ones are. The layout gets the distance between two
 * rows, and the segments what CSS adds around a spacer.
 */
export function trackSpacing(
  container: HTMLElement,
  /** Stands in for the container while that is empty; see `boxOf()`. */
  box: Element,
  layout: NaosVirtualLayout,
  hooks: Pick<
    NaosVirtualMeasureHooks,
    "getScrollOffset" | "setScrollOffset" | "onLayoutChanged" | "isRunning"
  >,
  measure: (element: Element) => Box,
  /** Takes the start of the list over. */
  measureOffset: () => void,
  /** Creates a spacer for the scroll axis. */
  createSpacer: (container: Element, existing: undefined, size: number) => HTMLElement,
) {
  const startOf = (element: Element): number => measure(element)[0]
  let gap: number | undefined
  // How much further down the list starts with row 0 than with a spacer.
  let inset = 0
  // What CSS adds between a spacer and the row after it.
  let lead = 0

  const spacing: NaosVirtualSpacing = [0, 0, 0]
  return [
    spacing,
    /** Where row 0 starts in the scrolled content, or would start after a leading spacer. */
    (isScroller: boolean): number => {
      const first = container.firstElementChild
      return first ? startOf(first) + (isSpacer(first) ? inset : 0) : isScroller ? 0 : startOf(box)
    },

    /**
     * Reads the rendered rows, and renders again if the spacing changed; with
     * `once` only until it is known. New spacing moves rows. The one at `anchor`
     * stays where it is on screen. Without `anchor` that is the one at the
     * viewport's start, and the change must not be painted yet.
     */
    (anchor?: number, once?: boolean): void => {
      // A correction would stop a smooth jump. Its `scrollend` reads the rows.
      if (hooks.isRunning() || (once && gap != null)) return
      // The first rows show padding that an empty list didn't.
      if (once) measureOffset()
      // Nothing to do while any two adjacent rows still have the known distance.
      let row: HTMLElement | undefined
      let rowSize = 0
      let distance = 0
      let end = NaN
      for (const next of container.children) {
        const [start, size, layoutSize] = measure(next)
        const px = start - end
        end = NaN
        // Hidden, transformed and faraway rows don't show where rows are laid out.
        if (!isSpacer(next) && size && Math.abs(size - layoutSize) < 1) {
          if (Math.abs(px - (gap || 0)) < 0.01) {
            gap = px
            return
          }
          // Rows next to each other, as in a grid with columns, aren't a distance.
          if (px > -size / 2) {
            row = next as HTMLElement
            rowSize = size
            distance = px
          }
          end = start + size
        }
      }
      if (!row) return

      // The reader's place counts from where the list started so far, unless
      // they are above it.
      if (hooks.getScrollOffset() < 0) measureOffset()
      let position = hooks.getScrollOffset()
      gap = distance
      const rowEnd = startOf(row) - gap
      // How far the new gap moves the row that stays in place.
      const jump = (anchor ?? layout.findIndex(position)) * layout.setGap(gap, rowSize)

      // What CSS adds around spacers depends on more than the rows' style. Two
      // spacers between two rows show it, and are gone before anything paints.
      // With `li + li`, that changes the row's margin, which mustn't animate.
      const transition = row.style.transition
      row.style.transition = "none"
      const before = createSpacer(container, undefined, rowSize)
      const after = createSpacer(container, undefined, rowSize)
      row.before(before, after)
      // What is painted already moved the rows by the change of `lead`.
      if (anchor) position += lead
      lead = startOf(row) - startOf(after) - rowSize
      spacing[2] = startOf(after) - startOf(before) - rowSize
      spacing[1] = lead + startOf(before) - rowEnd
      // Whether the first row's margin counts, too: start with a row, then with a spacer.
      let first = container.firstElementChild!
      if (!isSpacer(first)) first = after
      container.append(first)
      inset = startOf(container.firstElementChild!)
      container.prepend(first)
      inset -= startOf(first)
      spacing[0] = lead - inset
      before.remove()
      after.remove()

      // Reads the layout, so the row is back to its margin before it may animate again.
      measureOffset()
      row.style.transition = transition
      if (anchor) position -= lead
      hooks.setScrollOffset(position + jump, jump)
      hooks.onLayoutChanged()
    },
  ] as const
}
