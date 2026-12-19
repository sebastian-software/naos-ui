/**
 * Clamps an authored initial value into the range the author set, the same
 * way typed input is clamped. Without `min` or `max` there is no range, like a
 * native number input (#304). Empty and non-numeric values pass through.
 */
export function clampNumberInputValue(
  value: string,
  min: number | undefined,
  max: number | undefined,
): string {
  if (value === "") return value
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return value
  let next = parsed
  if (max !== undefined && next > max) next = max
  if (min !== undefined && next < min) next = min
  return next === parsed ? value : String(next)
}
