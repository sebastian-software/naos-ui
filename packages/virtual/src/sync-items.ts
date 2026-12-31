import type { NaosVirtualDriver } from "./types.js"

/** Rows above and below the visible ones that also show whether the list kept its order. */
const NEARBY_ROWS = 20

/**
 * Tells the driver about new items. The first visible row that still exists
 * stays in place, unless the rows around it changed their order. One of them
 * may have moved, like a chat that jumps to the top of a list. When none of the
 * visible rows is left, the next row takes their place.
 *
 * In any other case the scroll offset stays as it is: a missing correction is
 * better than a wrong one.
 */
export function syncItems<Item>(
  driver: Pick<NaosVirtualDriver, "anchorRange" | "setLength">,
  previous: readonly Item[],
  items: readonly Item[],
  keyOf: (item: Item, index: number) => unknown,
): void {
  const count = items.length
  const total = previous.length
  // The index of the row to hold, before and after the change.
  let from = -1
  let to = -1

  // Scrolling re-renders with the same array.
  const visible = previous !== items && total > 0 && driver.anchorRange()
  if (visible) {
    const [first, last] = visible
    const nearby = new Map<unknown, number>()
    const end = Math.min(total, last + NEARBY_ROWS)
    for (let i = Math.max(0, first - NEARBY_ROWS); i < end; i += 1) {
      nearby.set(keyOf(previous[i]!, i), i)
    }
    /** Where the nearby row at `i` was, or `-1` for any other row. */
    const oldIndex = (i: number): number =>
      i >= 0 && i < count ? (nearby.get(keyOf(items[i]!, i)) ?? -1) : -1

    // Most changes leave the row at its index, or add or remove rows only
    // above it. In content after the list, the end of the list is held.
    const moved = first + count - total
    if (oldIndex(first) === first) from = to = first
    else if (first >= total || oldIndex(moved) === first) {
      from = first
      to = moved
    } else {
      let found = 0
      let moves = 0
      let before = -1
      let beforeThat = -1
      for (let i = 0; i < count; i += 1) {
        const index = oldIndex(i)
        if (index < 0) continue
        found += 1
        if (index > before) {
          beforeThat = before
          if (from < 0 && index >= first) {
            from = index
            to = i
          }
        } else {
          // Either this row has moved or the one before it, which isn't held then.
          moves += 1
          if (index <= beforeThat) continue
          if (from === before) from = to = -1
        }
        before = index
      }
      // A few rows can be in order by chance, so it takes more of them when one
      // has moved, unless there are no more to compare.
      if (moves > 1 || found < (moves ? 8 : Math.min(4, nearby.size, count))) from = to = -1
      // None of the visible rows is left: the next one takes their place.
      else if (from >= last) from = first
    }
  }
  driver.setLength(count, to - from, from)
}
