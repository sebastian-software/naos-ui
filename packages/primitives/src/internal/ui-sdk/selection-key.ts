/**
 * The roving step for an arrow key: 1, -1 or 0 when the key doesn't move.
 *
 * `crossAxis` follows the APG radio group pattern, where all four arrows move
 * regardless of orientation (#347). Horizontal arrows are mirrored in RTL.
 */
export function selectionArrowStep(
  key: string,
  orientation: "horizontal" | "vertical",
  element: HTMLElement,
  { crossAxis = false }: { crossAxis?: boolean } = {},
): number {
  const vertical = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0
  if (vertical !== 0) return orientation === "vertical" || crossAxis ? vertical : 0
  if (key !== "ArrowLeft" && key !== "ArrowRight") return 0
  if (orientation === "vertical" && !crossAxis) return 0
  return (key === "ArrowRight") !== isRtl(element) ? 1 : -1
}

export function isRtl(element: Element): boolean {
  return getComputedStyle(element).direction === "rtl"
}

/**
 * `key` with ArrowLeft and ArrowRight swapped in an RTL context, so code that
 * treats ArrowRight as "next" follows the reading direction (#347).
 */
export function logicalArrowKey(key: string, element: Element): string {
  if (key !== "ArrowLeft" && key !== "ArrowRight") return key
  if (!isRtl(element)) return key
  return key === "ArrowLeft" ? "ArrowRight" : "ArrowLeft"
}
