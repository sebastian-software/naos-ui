/**
 * Reports a missing required value on a form-associated host, the way a native
 * `required` field does: the form won't submit and `checkValidity()` fails
 * until the value is filled in (#302). `anchor` is the shadow element the
 * browser points its message at; it falls back to the host. Returns the anchor
 * so `formControl({ validate })` uses it for custom messages too.
 */
export function syncRequiredValidity(
  internals: ElementInternals,
  missing: boolean,
  message: string,
  anchor: Element | null | undefined,
): HTMLElement | undefined {
  const target = anchor instanceof HTMLElement ? anchor : undefined
  if (missing) internals.setValidity({ valueMissing: true }, message, target)
  else internals.setValidity({})
  return target
}
