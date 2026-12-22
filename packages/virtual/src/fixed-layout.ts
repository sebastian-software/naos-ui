import type { NaosVirtualFixedOptions, NaosVirtualLayout } from "./types.js"

/**
 * Pure arithmetic layout for uniform-size items. Zero DOM access.
 *
 * Algorithms and interface shape follow RFC 0011 (inspired by virtua, MIT).
 */
export function fixedLayout(
  itemSize: number,
  options?: NaosVirtualFixedOptions,
): NaosVirtualLayout {
  const gap = options?.gap ?? 0
  const [paddingStart = 0, paddingEnd = 0] = options?.padding ?? []
  const valid = (v: number): boolean => v >= 0 && v < Infinity
  if (!(
    itemSize > 0 &&
    valid(itemSize) &&
    valid(gap) &&
    valid(paddingStart) &&
    valid(paddingEnd)
  )) {
    throw new RangeError("Invalid options")
  }

  const step = itemSize + gap
  let count = 0

  function setLength(nextCount: number, shift = false): number {
    const prev = count
    const prevTotal = shift ? total() : 0
    count = nextCount > 0 && nextCount < Infinity ? Math.floor(nextCount) : 0
    return !shift || count === prev ? 0 : total() - prevTotal
  }

  function size(index: number): number {
    return index >= 0 && index < count ? itemSize : 0
  }

  function offset(index: number): number {
    if (index <= 0 || count === 0) return paddingStart
    if (index >= count) return paddingStart + count * step - gap
    return paddingStart + index * step
  }

  const total = (): number => offset(count) + paddingEnd

  function findIndex(px: number): number {
    return count === 0 || px <= paddingStart
      ? 0
      : Math.min(count - 1, Math.floor((px - paddingStart) / step))
  }

  function range(startPx: number, endPx: number): readonly [number, number] {
    if (count === 0 || endPx <= startPx) return [0, 0]
    const start = Math.max(0, Math.min(count, Math.floor((startPx - paddingStart + gap) / step)))
    const end = Math.max(start, Math.min(count, Math.ceil((endPx - paddingStart) / step)))
    return [start, end]
  }

  return {
    measured: false,
    length: () => count,
    setLength,
    setSize: () => 0,
    size,
    offset,
    total,
    findIndex,
    range,
  }
}
