import type { NaosVirtualLayout } from "./types.js"

/**
 * Pure arithmetic layout for uniform-size items. Zero DOM access.
 *
 * Algorithms and interface shape follow RFC 0011 (inspired by virtua, MIT).
 */
export function fixedLayout(itemSize: number): NaosVirtualLayout {
  if (!(itemSize > 0 && itemSize < Infinity)) throw new RangeError("Invalid size")

  // From the start of one item to the start of the next.
  let step = itemSize
  let count = 0

  function setLength(nextCount: number, shift = 0): number {
    count = nextCount > 0 && nextCount < Infinity ? Math.floor(nextCount) : 0
    return shift * step
  }

  function size(index: number): number {
    return index >= 0 && index < count ? itemSize : 0
  }

  function offset(index: number): number {
    return Math.max(0, index < count ? index * step : count && (count - 1) * step + itemSize)
  }

  const total = (): number => offset(count)

  function findIndex(px: number): number {
    return Math.max(0, Math.min(count - 1, Math.floor(px / step)))
  }

  function range(startPx: number, endPx: number): readonly [number, number] {
    if (count === 0 || endPx <= startPx) return [0, 0]
    // `count` for a reader past the end.
    const start = Math.max(0, Math.min(count, Math.floor(startPx / step)))
    const end = Math.max(start, Math.min(count, Math.ceil(endPx / step)))
    return [start, end]
  }

  return {
    measured: false,
    length: () => count,
    setLength,
    setGap: (px, rowSize) => -step + (step = px + (itemSize = rowSize)),
    setSize: () => 0,
    size,
    offset,
    total,
    findIndex,
    range,
  }
}
