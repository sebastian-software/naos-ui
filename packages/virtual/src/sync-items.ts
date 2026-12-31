import type { NaosVirtualDriver } from "./types.js"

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
  // Scrolling re-renders with the same array.
  const visible = total && previous !== items && driver.anchorRange()
  if (visible) {
    const [first, last] = visible
    // In content after the list, the end of the list is held.
    if (first >= total) return driver.setLength(count, count - total, first)

    /**
     * Looks through a part of the new items for the rows that were up to
     * `distance` away from the visible ones, and holds one of them if at least
     * `enough` of them, or all, are there in the same order.
     */
    const hold = (begin: number, end: number, distance: number, enough: number): boolean => {
      const nearby = new Map<unknown, number>()
      for (let i = first - distance; i < last + distance; i += 1) {
        if (i in previous) nearby.set(keyOf(previous[i]!, i), i)
      }
      // The index of the row to hold, before and after the change.
      let from = -1
      let to = -1
      let found = 0
      let moves = 0
      let before = -1
      let beforeThat = -1
      for (let i = begin; i < end && i < count; i += 1) {
        const index = nearby.get(keyOf(items[i]!, i))
        if (index === undefined) continue
        found += 1
        if (index > before) {
          beforeThat = before
          if (from < 0 && index >= first) {
            from = index
            to = i
          }
        } else {
          // Either this row has moved or the one before it, which isn't held
          // then. A second one means a new order.
          moves += 1
          if (moves > 1) return false
          if (index <= beforeThat) continue
          if (from === before) from = to = -1
        }
        before = index
      }
      if (found < Math.min(enough, nearby.size, count)) return false
      // None of the visible rows is left: the next one takes their place.
      if (from >= last) from = first
      driver.setLength(count, to - from, from)
      return true
    }

    // Most changes leave all these rows together, not far from where they were.
    // Otherwise, a few rows can be in order by chance, so it takes eight. When
    // fewer are left, as after a filter, rows further away show the order.
    if (
      hold(Math.max(0, first - 500), first + 500, 20, count) ||
      hold(0, count, 20, 8) ||
      hold(0, count, 2000, 8)
    )
      return
  }
  driver.setLength(count)
}
