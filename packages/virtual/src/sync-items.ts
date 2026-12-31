import type { NaosVirtualDriver } from "./types.js"

/** Rows above the viewport that also vote on whether the list kept its order. */
const CONTEXT_ROWS = 5
/** Most rows compared, for viewports with very small rows. */
const MAX_ROWS = 50
/** Rows replaced by as many others above the reader before the search gives up. */
const SEARCH_SLACK = 1000

/** A row found in both arrays, linked to the next one that kept its place in the order. */
type KeptRow = { from: number; to: number; length: number; next?: KeptRow }

/**
 * Tells the driver about new items and keeps the first visible row that is
 * still in the list where it is on screen, wherever rows were added or removed.
 *
 * Compares the keys of the visible rows only. It first looks at the row's old
 * index, then searches as far as the length change can have moved it, so the
 * cost follows the change, not the length of the list. A re-sort or a new
 * result set leaves the scroll offset alone.
 */
export function syncItems<Item>(
  driver: Pick<NaosVirtualDriver, "anchorRange" | "setLength">,
  previous: readonly Item[],
  items: readonly Item[],
  keyOf: (item: Item, index: number) => unknown,
): void {
  const count = items.length
  const same = (from: number, to: number): boolean =>
    keyOf(previous[from]!, from) === keyOf(items[to]!, to)

  // Scrolling re-renders with the same array.
  const visible = previous === items ? undefined : driver.anchorRange()
  if (!visible) return driver.setLength(count)
  const [first, last] = visible
  const pastEnd = first >= previous.length
  if (!pastEnd && first < count && same(first, first)) return driver.setLength(count, 0, first)

  const start = Math.max(0, first - CONTEXT_ROWS)
  const wanted = new Map<unknown, number>()
  // The author may have shortened the previous array in place before copying it.
  for (let i = Math.min(last, first + MAX_ROWS, previous.length) - 1; i >= start; i -= 1) {
    wanted.set(keyOf(previous[i]!, i), i)
  }

  // From the end, so each row links to the longest run in order after it.
  const rows: KeptRow[] = []
  let kept: KeptRow | undefined
  const reach = Math.abs(count - previous.length) + SEARCH_SLACK
  for (
    let to = Math.min(count, last + reach) - 1;
    to >= Math.max(0, start - reach) && wanted.size;
    to -= 1
  ) {
    const key = keyOf(items[to]!, to)
    const from = wanted.get(key)
    if (from === undefined) continue
    wanted.delete(key)
    let next: KeptRow | undefined
    for (const row of rows) {
      if (row.from > from && row.length >= (next?.length ?? 0)) next = row
    }
    const row = { from, to, length: (next?.length ?? 0) + 1, next }
    rows.push(row)
    if (row.length >= (kept?.length ?? 0)) kept = row
  }

  // Some rows may have moved elsewhere. When more than a third did, it's a re-sort.
  if (!kept || kept.length * 3 < rows.length * 2) return driver.setLength(count)
  while (kept.from < first && kept.next) kept = kept.next

  // Every row between the last change above and the kept row moved by the same
  // distance, so bisecting finds where that change happened.
  const shift = kept.to - kept.from
  let at = kept.from
  for (let low = Math.max(0, -shift); low < at;) {
    const middle = (low + at) >> 1
    if (same(middle, middle + shift)) at = middle
    else low = middle + 1
  }
  // In content after the list, rows added or removed at its end are above the reader too.
  const end = previous.length + shift
  driver.setLength(pastEnd ? end : count, shift, at)
  if (pastEnd) driver.setLength(count, count - end, end)
}
