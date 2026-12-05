import type { NaosVirtualLayout, NaosVirtualSegment } from "./types.js"

/**
 * Computes alternating spacer and contiguous item-run segments for `[start, end)`
 * unioned with any valid `persistedIndices`.
 *
 * Persisted items outside `[start, end)` stay at their exact logical scroll
 * coordinates by splitting surrounding spacers, preserving monotonic DOM order
 * and exact total content size in normal flow (including inside `<tbody>`).
 */
export function computeVirtualSegments(
  layout: NaosVirtualLayout,
  start: number,
  end: number,
  persistedIndices?: readonly number[],
): NaosVirtualSegment[] {
  const count = layout.length()
  const total = layout.total()
  if (count === 0) {
    return total > 0 ? [{ kind: "spacer", size: total }] : []
  }

  const winStart = start < 0 ? 0 : start > count ? count : start
  const winEnd = end < winStart ? winStart : end > count ? count : end

  // Fast path: collect only persisted indices that actually lie outside [winStart, winEnd).
  let extra: number[] | undefined
  if (persistedIndices && persistedIndices.length > 0) {
    for (let i = 0; i < persistedIndices.length; i += 1) {
      const idx = persistedIndices[i]!
      if (Number.isInteger(idx) && idx >= 0 && idx < count && (idx < winStart || idx >= winEnd)) {
        ;(extra ??= []).push(idx)
      }
    }
  }

  const segments: NaosVirtualSegment[] = []

  if (!extra) {
    if (winStart === winEnd) {
      if (total > 0) segments.push({ kind: "spacer", size: total })
      return segments
    }
    const leading = layout.offset(winStart)
    if (leading > 0) segments.push({ kind: "spacer", size: leading })
    segments.push({ kind: "items", start: winStart, end: winEnd })
    const lastEnd = layout.offset(winEnd - 1) + layout.size(winEnd - 1)
    const trailing = total - lastEnd
    if (trailing > 0) segments.push({ kind: "spacer", size: trailing })
    return segments
  }

  // Build sorted, merged contiguous runs from the window and outside persisted indices.
  const runs: Array<[number, number]> = []
  if (winStart < winEnd) runs.push([winStart, winEnd])
  for (let i = 0; i < extra.length; i += 1) {
    const idx = extra[i]!
    runs.push([idx, idx + 1])
  }
  runs.sort((a, b) => a[0] - b[0])

  const merged: Array<[number, number]> = [runs[0]!]
  for (let i = 1; i < runs.length; i += 1) {
    const current = merged[merged.length - 1]!
    const next = runs[i]!
    if (next[0] <= current[1]) {
      if (next[1] > current[1]) current[1] = next[1]
    } else {
      merged.push(next)
    }
  }

  const firstRun = merged[0]!
  const leading = layout.offset(firstRun[0])
  if (leading > 0) segments.push({ kind: "spacer", size: leading })

  for (let i = 0; i < merged.length; i += 1) {
    const [runStart, runEnd] = merged[i]!
    segments.push({ kind: "items", start: runStart, end: runEnd })
    const nextRun = merged[i + 1]
    if (nextRun) {
      const prevEndPx = layout.offset(runEnd - 1) + layout.size(runEnd - 1)
      const gapPx = layout.offset(nextRun[0]) - prevEndPx
      if (gapPx > 0) segments.push({ kind: "spacer", size: gapPx })
    }
  }

  const lastRun = merged[merged.length - 1]!
  const lastEndPx = layout.offset(lastRun[1] - 1) + layout.size(lastRun[1] - 1)
  const trailing = total - lastEndPx
  if (trailing > 0) segments.push({ kind: "spacer", size: trailing })

  return segments
}
