import type { NaosVirtualSpacing } from "./spacing.js"
import type { NaosVirtualLayout, NaosVirtualSegment } from "./types.js"

/**
 * Computes alternating spacer and contiguous item-run segments for `[start, end)`
 * unioned with any valid `persistedIndices`.
 *
 * Persisted items outside `[start, end)` stay at their exact logical scroll
 * coordinates by splitting surrounding spacers, preserving monotonic DOM order
 * and exact total content size in normal flow (including inside `<tbody>`).
 * Spacers leave out the `spacing` that CSS puts next to them.
 */
export function computeVirtualSegments(
  layout: NaosVirtualLayout,
  start: number,
  end: number,
  persistedIndices: readonly number[] | undefined,
  [head, joint, tail]: NaosVirtualSpacing,
): NaosVirtualSegment[] {
  const count = layout.length()
  const winStart = Math.max(0, Math.min(count, start))
  const winEnd = Math.max(winStart, Math.min(count, end))

  // Contiguous runs: the window plus persisted indices that lie outside it.
  const runs: Array<[number, number]> = winStart < winEnd ? [[winStart, winEnd]] : []
  if (persistedIndices) {
    for (const idx of persistedIndices) {
      if (Number.isInteger(idx) && idx >= 0 && idx < count && (idx < winStart || idx >= winEnd)) {
        runs.push([idx, idx + 1])
      }
    }
    runs.sort((a, b) => a[0] - b[0])
  }

  // Merge touching runs and emit spacers for the gaps between them; `endPx` is
  // where the previous run ends in content coordinates, plus the spacing that
  // the next spacer has on both sides.
  const segments: NaosVirtualSegment[] = []
  let endPx = head
  for (let i = 0; i < runs.length;) {
    let [runStart, runEnd] = runs[i]!
    while (++i < runs.length && runs[i]![0] <= runEnd) {
      if (runs[i]![1] > runEnd) runEnd = runs[i]![1]
    }
    const gapPx = layout.offset(runStart) - endPx
    if (runStart && gapPx > 0) segments.push({ kind: "spacer", size: gapPx })
    segments.push({ kind: "items", start: runStart, end: runEnd })
    endPx = layout.offset(runEnd - 1) + layout.size(runEnd - 1) + joint
  }
  const trailing = layout.total() - endPx + joint - tail
  if (trailing > 0) segments.push({ kind: "spacer", size: trailing })
  return segments
}
