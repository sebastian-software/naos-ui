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
  if (!Number.isFinite(itemSize) || itemSize <= 0) {
    throw new RangeError(`fixedLayout size must be a positive finite number, got ${itemSize}.`)
  }
  const gap = options?.gap ?? 0
  if (!Number.isFinite(gap) || gap < 0) {
    throw new RangeError(`fixedLayout gap must be a non-negative finite number, got ${gap}.`)
  }
  const paddingStart = options?.padding?.[0] ?? 0
  const paddingEnd = options?.padding?.[1] ?? 0
  if (
    !Number.isFinite(paddingStart) ||
    paddingStart < 0 ||
    !Number.isFinite(paddingEnd) ||
    paddingEnd < 0
  ) {
    throw new RangeError("fixedLayout padding values must be non-negative finite numbers.")
  }

  const step = itemSize + gap
  let count = 0

  function setLength(nextCount: number, shift = false): number {
    const prev = count
    const prevTotal = total()
    count = Number.isFinite(nextCount) && nextCount > 0 ? Math.floor(nextCount) : 0
    if (!shift || count === prev) return 0
    return total() - prevTotal
  }

  function size(index: number): number {
    return index >= 0 && index < count ? itemSize : 0
  }

  function offset(index: number): number {
    if (index <= 0 || count === 0) return paddingStart
    if (index >= count) return paddingStart + count * step - gap
    return paddingStart + index * step
  }

  function total(): number {
    if (count === 0) return paddingStart + paddingEnd
    return paddingStart + count * step - gap + paddingEnd
  }

  function findIndex(px: number): number {
    if (count === 0 || px <= paddingStart) return 0
    const raw = Math.floor((px - paddingStart) / step)
    return raw >= count ? count - 1 : raw
  }

  function range(startPx: number, endPx: number): readonly [number, number] {
    if (count === 0 || endPx <= startPx) return [0, 0]
    const rawStart = Math.floor((startPx - paddingStart + gap) / step)
    const rawEnd = Math.ceil((endPx - paddingStart) / step)
    const start = rawStart <= 0 ? 0 : rawStart >= count ? count : rawStart
    const end = rawEnd <= start ? start : rawEnd >= count ? count : rawEnd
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
