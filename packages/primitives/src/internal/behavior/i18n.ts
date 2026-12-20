/** `tag` as a canonical locale, or undefined when it is empty or not a valid tag. */
export function canonicalLocale(tag: string | null | undefined): string | undefined {
  try {
    return Intl.getCanonicalLocales(tag?.trim().replaceAll("_", "-") || [])[0]
  } catch {
    return undefined
  }
}

/**
 * The locale a primitive formats in when its `locale` is empty: the nearest
 * `lang` around `element`, across shadow roots, then the browser's language,
 * then American English (#307). An empty or invalid `lang` means "unknown".
 */
export function hostLocale(element: Element): string {
  let node: Element | undefined = element
  let lang: string | null | undefined
  while (node && lang == null) {
    lang = node.closest("[lang]")?.getAttribute("lang")
    node = (node.getRootNode() as Partial<ShadowRoot>).host
  }
  return canonicalLocale(lang) ?? canonicalLocale(globalThis.navigator?.language) ?? "en-US"
}

/**
 * `template` with its `{placeholder}` replaced by `value`, as in an `i18n`
 * entry like `"Remove {file}"`. The function replacer keeps `$` in `value` literal.
 */
export const fillText = (template: string, value: string) =>
  template.replace(/\{\w+\}/, () => value)
